'use strict';
/* Sonora — основной процесс Electron: окно, трей, системные функции, SoundCloud API, загрузки. */
const {app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, shell, dialog, session, net, globalShortcut, clipboard, screen, protocol} = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const {Readable} = require('stream');

// свой протокол sonora:// — отдаёт локальные треки, обложки и видеофон с поддержкой перемотки (Range) и CORS (нужно эквалайзеру и визуализатору)
protocol.registerSchemesAsPrivileged([{scheme: 'sonora', privileges: {standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true}}]);

app.setAppUserModelId('com.sonora.player');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// экономия памяти: без «запасного» процесса отрисовки (он висит в памяти впустую) и без поиска Chromecast-устройств
app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess,MediaRouter,DialMediaRouteProvider,GlobalMediaControls');

const ASSETS = path.join(__dirname, 'assets');
let discordState = {status:'off',user:''};
// ID приложения Discord, встроенный в сборку: статус работает у всех сразу после установки
const DISCORD_APP_ID = '1587912410231214226';
const DATA = app.getPath('userData');
let core;
const API = 'https://api-v2.soundcloud.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

let settings, account, saveT;
function saveSettings() {
  clearTimeout(saveT);
  saveT = setTimeout(() => core.call('saveSettings', settings).catch(console.error), 250);
}
const downloadDir = () => settings.downloadDir || path.join(app.getPath('music'), 'Sonora');

/* ---------- сеть ---------- */
class SCError extends Error {}
async function http(url, {raw = false, timeout = 20000} = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await net.fetch(url, {headers: {'User-Agent': UA, Accept: '*/*'}, signal: ctrl.signal});
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    return raw ? r : await r.text();
  } catch (e) {
    if (e.status) throw e;
    throw new SCError(e.name === 'AbortError' ? 'SoundCloud не ответил вовремя.' : 'Нет соединения с SoundCloud.');
  } finally { clearTimeout(t); }
}

async function findClientId() {
  const page = await http('https://soundcloud.com/');
  const scripts = [...page.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map(m => m[1]).reverse();
  for (const src of scripts) {
    let js; try { js = await http(src); } catch (e) { continue; }
    const m = js.match(/client_id\s*[:=]\s*"([0-9a-zA-Z]{32})"/) || js.match(/client_id=([0-9a-zA-Z]{32})/);
    if (m) return m[1];
  }
  throw new SCError('Не удалось получить client_id. Укажите его вручную в настройках.');
}
let cidPromise = null;
async function clientId(refresh) {
  if (!refresh && settings.client_id) return settings.client_id;
  if (!cidPromise) cidPromise = findClientId().finally(() => { cidPromise = null; });
  settings.client_id = await cidPromise; saveSettings();
  return settings.client_id;
}

async function sc(p, params = {}, absolute = false) {
  for (const attempt of [0, 1]) {
    const q = new URLSearchParams(Object.assign({}, params, {client_id: await clientId(attempt === 1)}));
    const base = absolute ? p : API + p;
    try { return JSON.parse(await http(base + (base.includes('?') ? '&' : '?') + q)); }
    catch (e) {
      if (e instanceof SCError) throw e;
      if ((e.status === 401 || e.status === 403) && attempt === 0) continue;
      if (e.status === 404) throw new SCError('Не найдено на SoundCloud.');
      if (e.status === 429) throw new SCError('SoundCloud временно ограничил запросы. Подождите минуту.');
      throw new SCError('SoundCloud ответил ошибкой ' + (e.status || e.message) + '.');
    }
  }
  throw new SCError('Доступ запрещён.');
}

const tracks = new Map();
function remember(t) {
  if (!t?.media) return;
  tracks.delete(t.id);
  tracks.set(t.id, {...t,_at:Date.now()});
  if (tracks.size > 1200) tracks.delete(tracks.keys().next().value);
}
async function getTrack(id) {
  const cached = tracks.get(id);
  if (cached && Date.now() - cached._at < 1200000) return cached;
  const t = await sc('/tracks/' + id);
  remember(t);
  return t;
}
async function transport(op,args) {
  if (op === 'track') return getTrack(args);
  const [route,params] = args;
  if (op === 'sc') {
    const absolute = route.startsWith('https://');
    let url = route;
    if (absolute) {
      const u = new URL(route);
      if (!/^(?:[\w-]+\.)*soundcloud\.com$/i.test(u.hostname)) throw new SCError('Неверный адрес SoundCloud');
      u.searchParams.delete('client_id');
      url = u.toString();
    }
    const result = await sc(url,params,absolute);
    remember(result);
    for (const t of Array.isArray(result) ? result : result.collection || result.tracks || []) remember(t.track || t);
    return result;
  }
  if (op === 'vk') {
    const result = await vk(route,params);
    for (const t of Array.isArray(result) ? result : result.items || []) {
      if (!t.url || !t.owner_id) continue;
      vkUrls.set(t.owner_id + '_' + t.id, {url:t.url,at:Date.now()});
      if (vkUrls.size > 5000) vkUrls.delete(vkUrls.keys().next().value);
    }
    return result;
  }
  throw Error('Неизвестный сервис');
}
const H = Object.create(null);
for (const name of ['search','resolve','likes','stream','vkMy','vkPlaylists','vkPlaylist','vkSearch','vkResolve']) {
  H[name] = async arg => {
    if (name === 'vkResolve') arg = decodeURIComponent(String(arg || ''));
    if (name === 'resolve' || name === 'likes') {
      const url = String(name === 'resolve' ? arg : arg?.url).trim();
      if (/^https?:\/\/on\.soundcloud\.com\//i.test(url)) {
        try {
          const redirect = (await http(url,{raw:true})).url;
          arg = name === 'resolve' ? redirect : {...arg,url:redirect};
        } catch { /* the resolver can still accept the original link */ }
      }
    }
    const user = ['vkMy','vkPlaylists'].includes(name) ? settings.vkUser || await vkSaveToken(settings.vkToken) : null;
    try {
      return await core.call('provider',{name,arg,user,quality:settings.quality,likesCount:settings.likesCount});
    } catch (e) {
      if (name === 'stream') tracks.delete(arg?.id ?? arg);
      throw new SCError(e.message);
    }
  };
}
H.parseList = text => core.call('parseList',text);
H.queue = data => core.call('queue',data);
H.settingsHtml = data => core.call('settingsHtml',data);
H.waveform = async (url) => {
  if (!/^https:\/\/waves?\.sndcdn\.com\//.test(url || '')) return [];
  if (url.endsWith('.png')) url = url.slice(0, -4) + '.json';
  return core.call('waveform',JSON.parse(await http(url)));
};

/* ---------- загрузки ---------- */
const downloads = new Map();
let dlPush = null;
function pushDownloads() {
  if (dlPush) return;
  dlPush = setTimeout(() => { dlPush = null; send('downloads', [...downloads.values()].sort((a, b) => b.at - a.at)); }, 250);
}
const safeName = s => (String(s).replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim().replace(/^\.+|\.+$/g, '').replace(/\s+/g, ' ').slice(0, 150)) || 'track';

async function runDownload(d, id) {
  try {
    const t = await getTrack(id);
    if (!(t.downloadable && t.has_downloads_left !== false)) throw new SCError('Автор не разрешил скачивание этого трека.');
    const link = (await sc('/tracks/' + id + '/download')).redirectUri;
    if (!link) throw new SCError('SoundCloud не выдал ссылку на файл.');
    const r = await http(link, {raw: true, timeout: 120000});
    const cd = r.headers.get('content-disposition') || '';
    const m = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i);
    let ext = path.extname(m ? decodeURIComponent(m[1]) : new URL(link).pathname);
    if (!/^\.[A-Za-z0-9]{2,5}$/.test(ext || '')) ext = '.mp3';
    const dir = downloadDir(); fs.mkdirSync(dir, {recursive: true});
    const base = safeName((settings.fileTemplate || '{artist} - {title}')
      .replace(/\{artist\}/g, (t.user || {}).username || '').replace(/\{title\}/g, t.title || '')
      .replace(/\{genre\}/g, t.genre || '').replace(/\{id\}/g, t.id));
    let file = path.join(dir, base + ext), n = 2;
    while (fs.existsSync(file)) file = path.join(dir, `${base} (${n++})${ext}`);
    d.total = +(r.headers.get('content-length') || 0); d.file = path.basename(file); d.path = file;
    const out = fs.createWriteStream(file + '.part');
    const reader = r.body.getReader();
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (!out.write(Buffer.from(value))) await new Promise(res => out.once('drain', res));
      d.done += value.length; pushDownloads();
    }
    await new Promise((res, rej) => out.end(err => err ? rej(err) : res()));
    fs.renameSync(file + '.part', file);
    d.state = 'done';
    if (settings.openAfterDownload) shell.showItemInFolder(file);
  } catch (e) {
    d.state = 'error'; d.error = e instanceof SCError ? e.message : 'Ошибка загрузки: ' + e.message;
  }
  pushDownloads();
}
H.download = ({id, title}) => {
  const d = {id: crypto.randomBytes(5).toString('hex'), track: id, title: title || '', state: 'running', done: 0, total: 0, file: '', path: '', error: '', at: Date.now()};
  downloads.set(d.id, d); runDownload(d, id); pushDownloads();
  return d;
};
H.downloads = () => [...downloads.values()].sort((a, b) => b.at - a.at);
H.clearDownloads = () => { for (const [k, d] of downloads) if (d.state !== 'running') downloads.delete(k); pushDownloads(); return true; };
H.openFolder = () => { fs.mkdirSync(downloadDir(), {recursive: true}); shell.openPath(downloadDir()); return true; };
H.showFile = (p) => { if (p && fs.existsSync(p)) shell.showItemInFolder(p); return true; };

/* ---------- настройки, библиотека, состояние ---------- */
H.getSettings = () => Object.assign({}, settings, {downloadDirResolved: downloadDir(), version: app.getVersion(), platform: process.platform,
  bgImageUrl: settings.bgImage ? mediaUrl(settings.bgImage) + '?v=' + (settings.bgStamp || 0) : '',
  bgVideoUrl: settings.bgVideo ? mediaUrl(settings.bgVideo) + '?v=' + (settings.bgVideoStamp || 0) : ''});
H.pickBackground = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Фоновое изображение', properties: ['openFile'], filters: [{name: 'Изображения', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp']}]});
  if (r.canceled || !r.filePaths[0]) return null;
  return H.setBackgroundFrom(r.filePaths[0]);
};
H.clearBackground = () => background({clear:'image'});
H.setSettings = (patch) => {
  Object.assign(settings, patch || {}); saveSettings(); applySystemSettings(patch || {});
  return H.getSettings();
};
H.resetSettings = async () => {
  settings = await core.call('resetSettings',settings);
  saveSettings(); applySystemSettings(settings);
  return H.getSettings();
};
for (const op of ['getLibrary','saveLibrary','getState','saveState']) H[op] = data => core.call(op,data);
H.pickFolder = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Папка для загрузок', defaultPath: downloadDir(), properties: ['openDirectory', 'createDirectory']});
  if (r.canceled || !r.filePaths[0]) return null;
  settings.downloadDir = r.filePaths[0]; saveSettings();
  return settings.downloadDir;
};
H.exportLibrary = async () => {
  const r = await dialog.showSaveDialog(win, {title: 'Экспорт библиотеки', defaultPath: path.join(app.getPath('documents'), 'sonora-library.json'), filters: [{name: 'JSON', extensions: ['json']}]});
  if (r.canceled || !r.filePath) return false;
  return core.call('exportLibrary', r.filePath);
};
H.importLibrary = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Импорт библиотеки', filters: [{name: 'JSON', extensions: ['json']}], properties: ['openFile']});
  if (r.canceled || !r.filePaths[0]) return null;
  return core.call('importLibrary', r.filePaths[0]);
};
H.clearCache = async () => { await session.defaultSession.clearCache(); tracks.clear(); return true; };
H.copy = (text) => { clipboard.writeText(String(text || '')); return true; };
H.openExternal = (url) => { if (/^https?:\/\//.test(url || '')) shell.openExternal(url); return true; };
H.openDataFolder = () => { shell.openPath(DATA); return true; };
H.player = (st) => { playerState = Object.assign(playerState, st || {}); updateTray(); updateThumbar(); return core.call('discordUpdate',playerState); };
H.discordStatus = () => discordState;
function applyDiscord() {
  core.call('discordConfigure',{enabled:settings.discordRpc,pid:process.pid,
    clientId:String(settings.discordClientId || '').trim() || DISCORD_APP_ID,
    showPaused:settings.discordShowPaused,buttons:settings.discordButtons,showCover:settings.discordCover}).catch(console.error);
}
function nativeEvent(name,data) {
  if (name === 'discord') { discordState = data; send('discord',data); }
}
const iconFile = () => path.join(ASSETS, settings.appIcon === 'clear' ? 'icons/clear.png' : 'icon.png');

/* ---------- аккаунты, друзья и комнаты (сервер Sonora) ---------- */
const os = require('os');
const nodeHttp = require('http');
const nodeHttps = require('https');
const saveAccount = () => core.call('saveAccount',account).catch(console.error);
const normServer = u => { u = String(u || '').trim().replace(/\/+$/, ''); if (!u) return ''; if (!/^https?:\/\//i.test(u)) u = 'http://' + u; if (!/:\d+$/.test(u.replace(/^https?:\/\//, '')) && /^http:/i.test(u)) u += ':8787'; return u; };
const serverUrl = () => normServer(settings.accServer) || 'http://127.0.0.1:8787';

// встроенный сервер — чтобы аккаунты работали «из коробки», а друзья могли подключиться к этому ПК
let hosted = null, hostErr = '', hostReady = Promise.resolve();
function lanAddrs(port) {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${port}`);
  return out;
}
async function restartHost() {
  if (hosted) { try { await hosted.close(); } catch (e) { /* уже закрыт */ } hosted = null; }
  hostErr = '';
  if (!settings.accHost) return;
  try {
    const srv = require('./server/sonora-server');
    hosted = await srv.start({port: +settings.accPort || 8787, host: settings.accShare ? '0.0.0.0' : '127.0.0.1', dataDir: path.join(DATA, 'server'),
      log: (...a) => { if (/error/i.test(String(a[0]))) try { fs.appendFileSync(path.join(DATA, 'error.log'), new Date().toISOString() + ' server ' + a.map(x => x && x.stack || x).join(' ') + '\n'); } catch (_) { /* нет доступа */ } }});
  } catch (e) {
    hostErr = e.code === 'EADDRINUSE' ? `Порт ${settings.accPort} занят другой программой (возможно, сервер уже запущен)` : e.message;
  }
}

function accRequest(method, p, body, token = account.token, base = serverUrl()) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(base + p); } catch (e) { return reject(new SCError('Неверный адрес сервера')); }
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = (u.protocol === 'https:' ? nodeHttps : nodeHttp).request(u, {method, timeout: 12000, headers: Object.assign({Accept: 'application/json'},
      data ? {'Content-Type': 'application/json', 'Content-Length': data.length} : {}, token ? {Authorization: 'Bearer ' + token} : {})}, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let j; try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { return reject(new SCError('Сервер ответил непонятно — это точно сервер Sonora?')); }
        if (res.statusCode === 401 && token && token === account.token && p !== '/auth/login') { accDropSession(); }
        if (!j.ok) return reject(new SCError(j.error || 'Ошибка сервера'));
        resolve(j.data);
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', e => reject(new SCError(e.message === 'timeout' ? 'Сервер не отвечает' : /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH/.test(e.code || e.message) ? 'Нет связи с сервером ' + base.replace(/^https?:\/\//, '') : 'Сеть: ' + e.message)));
    if (data) req.write(data);
    req.end();
  });
}

// поток событий (Server-Sent Events) — друзья, приглашения, комнаты
let sse = null, sseT = null, sseDelay = 1500, sseState = 'off';
function sseStatus(s) { if (sseState !== s) { sseState = s; send('social', {ev: '_conn', data: {state: s}}); } }
function sseStop() { clearTimeout(sseT); if (sse) { try { sse.destroy(); } catch (e) { /* ок */ } sse = null; } sseStatus('off'); }
function sseStart() {
  sseStop();
  if (!account.token) return;
  let u; try { u = new URL(serverUrl() + '/events'); } catch (e) { return; }
  sseStatus('connecting');
  const req = (u.protocol === 'https:' ? nodeHttps : nodeHttp).get(u, {headers: {Authorization: 'Bearer ' + account.token, Accept: 'text/event-stream'}}, res => {
    if (res.statusCode === 401) { res.resume(); accDropSession(); return; }
    if (res.statusCode !== 200) { res.resume(); return retry(); }
    if (res.socket) res.socket.setKeepAlive(true, 15000);
    sseDelay = 1500; sseStatus('on');
    let buf = '';
    // ИСПРАВЛЕНО: сторожевой таймер. Сервер шлёт ping каждые 20 с; если 50 с тишина — соединение «зависло»
    // (сон ПК, смена Wi-Fi, VPN) и раньше так и оставалось «Подключено», а события комнаты не приходили.
    let dogT = null;
    const feed = () => { clearTimeout(dogT); dogT = setTimeout(() => { try { req.destroy(new Error('sse timeout')); } catch (e) { /* ок */ } retry(); }, 50000); };
    feed();
    res.on('close', () => clearTimeout(dogT));
    res.setEncoding('utf8');
    res.on('data', chunk => {
      feed();
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        let ev = 'message', data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) ev = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (!data) continue;
        try { const d = JSON.parse(data); if (ev === 'hello' && d.me) { account.user = d.me; saveAccount(); } send('social', {ev, data: d}); } catch (e) { /* битое событие */ }
      }
    });
    res.on('end', retry); res.on('error', retry);
  });
  req.on('error', retry);
  sse = req;
  function retry() {
    if (sse !== req) return;
    sse = null; sseStatus(account.token ? 'connecting' : 'off');
    clearTimeout(sseT);
    if (account.token) sseT = setTimeout(sseStart, sseDelay);
    sseDelay = Math.min(15000, sseDelay * 1.6);
  }
}
function accDropSession() {
  if (!account.token) return;
  account.token = ''; saveAccount(); sseStop();
  send('social', {ev: 'logout', data: {reason: 'Сессия истекла — войди снова'}});
}

H.accInfo = async () => {
  // ИСПРАВЛЕНО: не ждём встроенный сервер бесконечно — иначе кнопка аккаунта «висит» при запуске
  await Promise.race([hostReady.catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
  return {server: serverUrl(), user: account.token ? account.user : null, loggedIn: !!account.token, conn: sseState,
    host: {on: !!hosted, enabled: !!settings.accHost, share: !!settings.accShare, port: +settings.accPort || 8787, error: hostErr,
      addrs: hosted && settings.accShare ? lanAddrs(hosted.port) : []}};
};
H.accPing = async (url) => {
  const base = normServer(url) || serverUrl();
  const d = await accRequest('GET', '/ping', undefined, '', base);
  if (!d || d.name !== 'sonora-server') throw new SCError('По этому адресу не сервер Sonora');
  return Object.assign({url: base}, d);
};
H.accSetServer = async (url) => {
  const base = normServer(url); if (!base) throw new SCError('Укажи адрес сервера');
  if (base !== serverUrl() && account.token) { account.token = ''; account.user = null; saveAccount(); sseStop(); }
  settings.accServer = base; saveSettings();
  return H.accInfo();
};
H.accAuth = async ({mode, login, password, name}) => {
  const d = await accRequest('POST', mode === 'register' ? '/auth/register' : '/auth/login', {login, password, name}, '');
  account = {token: d.token, user: d.user}; saveAccount();
  settings.accSkip = false; saveSettings();
  sseStart();
  return d.user;
};
H.accLogout = async () => {
  if (account.token) { try { await accRequest('POST', '/auth/logout', {}); } catch (e) { /* сервер недоступен — всё равно выходим */ } }
  account = {token: '', user: null}; saveAccount(); sseStop();
  return true;
};
H.accHostApply = async (patch) => {
  for (const k of ['accHost', 'accShare', 'accPort']) if (patch && k in patch) settings[k] = k === 'accPort' ? Math.min(65535, Math.max(1024, +patch[k] || 8787)) : !!patch[k];
  saveSettings();
  hostReady = restartHost(); await hostReady;
  if (account.token) sseStart();
  return H.accInfo();
};
H.net = async ({m = 'GET', p = '/', b} = {}) => {
  if (!account.token) throw new SCError('Сначала войди в аккаунт');
  if (!/^\/[\w\-/.?=&%@]*$/.test(p)) throw new SCError('Неверный запрос');
  const d = await accRequest(String(m).toUpperCase(), p, b);
  if (p === '/me' && d && d.id) { account.user = d; saveAccount(); }
  return d;
};

ipcMain.handle('sd', async (_e, ch, arg) => {
  const fn = H[ch];
  if (!fn) return {ok: false, error: 'Неизвестная команда'};
  try { return {ok: true, data: await fn(arg)}; }
  catch (e) { return {ok: false, error: e instanceof SCError ? e.message : 'Ошибка: ' + e.message}; }
});

/* ---------- окно ---------- */
/* ---------- локальные файлы: протокол sonora:// ---------- */
const AUDIO_RE = /\.(mp3|m4a|mp4|aac|flac|wav|ogg|oga|opus|webm)$/i;
const mediaUrl = p => 'sonora://media/' + Buffer.from(String(p), 'utf8').toString('base64url') + path.extname(p).toLowerCase();
async function handleMedia(req) {
  try {
    const key = new URL(req.url).pathname.slice(1);
    const media = await core.call('media',{key,range:req.headers.get('range')});
    const body = media.path ? Readable.toWeb(fs.createReadStream(media.path,media.options)) : null;
    return new Response(body,{status:media.status,headers:media.headers});
  } catch {
    return new Response('not found',{status:404});
  }
}
H.accent = data => core.call('accent',data);
H.addPaths = paths => core.call('addPaths', paths);
H.pickAudioFiles = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Добавить треки', properties: ['openFile', 'multiSelections'],
    filters: [{name: 'Аудио', extensions: ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'oga', 'opus', 'webm', 'mp4']}, {name: 'Все файлы', extensions: ['*']}]});
  if (r.canceled || !r.filePaths.length) return [];
  return H.addPaths(r.filePaths);
};
H.pickAudioFolder = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Добавить папку с музыкой', properties: ['openDirectory']});
  if (r.canceled || !r.filePaths[0]) return [];
  return H.addPaths(r.filePaths);
};
H.filesExist = paths => core.call('filesExist', paths);
H.pickCover = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Обложка трека', properties: ['openFile'], filters: [{name: 'Изображения', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif']}]});
  if (r.canceled || !r.filePaths[0]) return null;
  return core.call('cover',r.filePaths[0]);
};
const argFiles = argv => (argv || []).slice(1).filter(a => !a.startsWith('-') && AUDIO_RE.test(a) && fs.existsSync(a));
let pendingOpen = argFiles(process.argv);
H.pendingFiles = async () => { const p = pendingOpen; pendingOpen = []; return p.length ? H.addPaths(p) : []; };

/* ---------- фон: видео, перетаскивание картинки, темы ---------- */
async function background(patch) {
  Object.assign(settings,await core.call('background',{...patch,mode:settings.bgMode}));
  saveSettings();
  return H.getSettings();
}
H.pickBackgroundVideo = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Видео для фона', properties: ['openFile'], filters: [{name: 'Видео', extensions: ['mp4', 'webm', 'mkv', 'mov', 'm4v']}]});
  if (r.canceled || !r.filePaths[0]) return null;
  return H.setBackgroundFrom(r.filePaths[0]);
};
H.clearBackgroundVideo = () => background({clear:'video'});
H.setBackgroundFrom = src => background({path:src});
H.exportTheme = async (theme) => {
  const name = safeName((theme && theme.name) || 'Моя тема');
  const r = await dialog.showSaveDialog(win, {title: 'Экспорт темы', defaultPath: path.join(app.getPath('documents'), name + '.sonora-theme.json'), filters: [{name: 'Тема Sonora', extensions: ['json']}]});
  if (r.canceled || !r.filePath) return false;
  return core.call('exportTheme',{path:r.filePath,theme});
};
H.importTheme = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Импорт темы', properties: ['openFile'], filters: [{name: 'Тема Sonora', extensions: ['json']}]});
  if (r.canceled || !r.filePaths[0]) return null;
  return core.call('importTheme',r.filePaths[0]);
};

/* ---------- ВКонтакте ----------
   Открытого API для музыки у VK нет, поэтому используется тот же способ, что у сторонних клиентов:
   вход через официальную страницу oauth.vk.com от имени приложения Kate Mobile. Пароль программа не видит. */
const VK_CLIENT = '2685278';
const VK_UA = 'KateMobileAndroid/56 lite-460 (Android 4.4.2; SDK 19; x86; unknown Android SDK built for x86; en)';
const VK_V = '5.131';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function vk(method, params = {}, token = settings.vkToken) {
  if (!token) throw new SCError('ВКонтакте не подключён — войди во вкладке «Импорт → ВКонтакте».');
  for (let attempt = 0; attempt < 4; attempt++) {
    let j;
    try {
      const r = await net.fetch('https://api.vk.com/method/' + method, {method: 'POST',
        headers: {'User-Agent': VK_UA, 'Content-Type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams({...params, access_token: token, v: VK_V, lang: 'ru'}).toString()});
      j = await r.json();
    } catch (e) { throw new SCError('Нет соединения с ВКонтакте.'); }
    if (!j.error) return j.response;
    const c = j.error.error_code;
    if (c === 6 || c === 9 || c === 10) { await sleep(450 * (attempt + 1)); continue; }
    if (c === 5) {
      if (token === settings.vkToken) { settings.vkToken = ''; settings.vkUser = null; saveSettings(); }
      throw new SCError('Сессия ВКонтакте недействительна. Войди заново.');
    }
    if (c === 25) throw new SCError('ВКонтакте требует подтвердить вход. Выйди и войди заново или вставь токен вручную.');
    if (c === 14) throw new SCError('ВКонтакте просит ввести капчу. Подожди пару минут и попробуй снова.');
    if (c === 15 || c === 201 || c === 203 || c === 30) throw new SCError('Нет доступа: аудиозаписи скрыты настройками приватности.');
    if (c === 3 || c === 1116 || c === 270) throw new SCError('ВКонтакте не отдаёт музыку этому способу входа. Попробуй импорт списком треков.');
    if (c === 100 || c === 104) throw new SCError('ВКонтакте: не найдено.');
    throw new SCError('ВКонтакте: ' + (j.error.error_msg || 'ошибка ' + c));
  }
  throw new SCError('ВКонтакте временно ограничил запросы. Подожди немного.');
}
const vkUrls = new Map();
H.vkLogin = () => new Promise((resolve) => {
  const w = new BrowserWindow({width: 520, height: 700, parent: win, modal: true, title: 'Вход ВКонтакте', backgroundColor: '#ffffff', autoHideMenuBar: true,
    icon: path.join(ASSETS, 'icon.png'), webPreferences: {partition: 'persist:vk', sandbox: true, contextIsolation: true, nodeIntegration: false}});
  w.setMenu(null);
  let done = false;
  const finish = async (u) => {
    if (done || !u.startsWith('https://oauth.vk.com/blank.html')) return;
    done = true;
    const h = new URLSearchParams((u.split('#')[1] || u.split('?')[1] || ''));
    setTimeout(() => { if (!w.isDestroyed()) w.close(); }, 50);
    if (!h.get('access_token')) return resolve({ok: false, error: h.get('error_description') || 'Вход отменён'});
    try { resolve({ok: true, user: await vkSaveToken(h.get('access_token'))}); } catch (e) { resolve({ok: false, error: e.message}); }
  };
  w.webContents.on('will-redirect', (_e, u) => finish(u));
  w.webContents.on('will-navigate', (_e, u) => finish(u));
  w.webContents.on('did-navigate', (_e, u) => finish(u));
  w.webContents.setWindowOpenHandler(({url}) => { if (/^https?:/.test(url)) shell.openExternal(url); return {action: 'deny'}; });
  w.on('closed', () => { if (!done) resolve({ok: false, error: ''}); });
  w.loadURL('https://oauth.vk.com/authorize?' + new URLSearchParams({client_id: VK_CLIENT, scope: 'audio,offline', redirect_uri: 'https://oauth.vk.com/blank.html',
    display: 'page', response_type: 'token', revoke: '1'}), {userAgent: UA});
});
async function vkSaveToken(token) {
  const [u] = await vk('users.get', {fields: 'photo_100'}, token);
  settings.vkToken = token; settings.vkUser = {id: u.id, name: `${u.first_name} ${u.last_name}`.trim(), photo: u.photo_100 || ''};
  saveSettings();
  return settings.vkUser;
}
H.vkSetToken = async (s) => {
  const m = String(s || '').match(/access_token=([^&\s]+)/) || String(s || '').trim().match(/^([a-zA-Z0-9._-]{40,})$/);
  if (!m) throw new SCError('Не похоже на токен ВКонтакте.');
  return vkSaveToken(m[1]);
};
H.vkLogout = async () => {
  settings.vkToken = ''; settings.vkUser = null; saveSettings(); vkUrls.clear();
  try { await session.fromPartition('persist:vk').clearStorageData(); } catch (e) { /* ок */ }
  return true;
};
H.vkStream = async (vkId) => {
  const key = String(vkId).split('_').slice(0, 2).join('_');
  let c = vkUrls.get(key);
  if (!c || !c.url || Date.now() - c.at > 15 * 60 * 1000) {
    const r = await vk('audio.getById', {audios: vkId});
    const a = (r || [])[0];
    if (!a || !a.url) { vkUrls.delete(key); throw new SCError('Трек недоступен во ВКонтакте (ограничен правообладателем или удалён).'); }
    c = {url: a.url, at: Date.now()}; vkUrls.set(key, c);
  }
  if (vkUrls.size > 5000) vkUrls.delete(vkUrls.keys().next().value);
  return {url: c.url, hls: /\.m3u8/.test(c.url), index: 0, total: 1};
};

// скачивание любых треков в MP3, обложки и тексты песен
require('./extras')({native:(op,data) => core.call(op,data), H, net, shell, getSettings: () => settings, downloadDir, downloads, pushDownloads, safeName, getTrack, sc, SCError, DATA, UA});

let win = null, tray = null, quitting = false, mini = false, normalBounds = null;
let playerState = {title: '', artist: '', playing: false};
const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };

function visibleBounds(b) {
  if (!b) return null;
  const area = screen.getDisplayMatching(b).workArea;
  const ok = b.x < area.x + area.width - 50 && b.x + b.width > area.x + 50 && b.y >= area.y - 10 && b.y < area.y + area.height - 50;
  return ok ? b : null;
}

function createWindow() {
  const b = visibleBounds(settings.bounds) || {width: 1280, height: 820};
  win = new BrowserWindow({
    ...b, minWidth: 940, minHeight: 620, frame: false, show: false, backgroundColor: '#0b0b0c',
    title: 'Sonora', icon: iconFile(), alwaysOnTop: !!settings.alwaysOnTop,
    webPreferences: {preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: false},
  });
  if (settings.bounds && settings.bounds.maximized) win.maximize();
  win.setMenu(null);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  const hidden = process.argv.includes('--hidden') && settings.startMinimized;
  win.once('ready-to-show', () => { if (!hidden) win.show(); updateThumbar(); });

  const remember = () => {
    if (mini || win.isMinimized() || win.isFullScreen()) return;
    settings.bounds = win.isMaximized() ? Object.assign({}, settings.bounds || win.getBounds(), {maximized: true}) : Object.assign(win.getBounds(), {maximized: false});
    saveSettings();
  };
  win.on('resize', remember); win.on('move', remember);
  win.on('maximize', () => send('win-state', {maximized: true}));
  win.on('unmaximize', () => send('win-state', {maximized: false}));
  win.on('close', e => {
    if (!quitting && settings.closeToTray && tray) { e.preventDefault(); win.hide(); }
  });
  win.on('show', updateThumbar);
  // окно спрятано в трей / свёрнуто — отпускаем лишнюю память
  const trim = () => { if (!settings.trimMemory) return; send('cmd', 'trim'); win.webContents.session.clearCache().catch(() => {}); };
  win.on('hide', trim); win.on('minimize', trim);
  win.webContents.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') setTimeout(() => { if (win && !win.isDestroyed()) win.reload(); }, 500); });

  // внешние ссылки — в системный браузер
  win.webContents.setWindowOpenHandler(({url}) => { if (/^https?:/.test(url)) shell.openExternal(url); return {action: 'deny'}; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); } });
}

ipcMain.on('win', (_e, a) => {
  if (!win) return;
  if (a === 'min') win.minimize();
  else if (a === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
  else if (a === 'close') win.close();
  else if (a === 'quit') { app.quit(); }
  else if (a === 'mini') toggleMini();
  else if (a === 'full') { if (mini) toggleMini(); win.setFullScreen(!win.isFullScreen()); }
  else if (a === 'unfull') { if (win.isFullScreen()) win.setFullScreen(false); }
  else if (a === 'devtools') win.webContents.toggleDevTools();
});

function toggleMini() {
  mini = !mini;
  if (mini) {
    normalBounds = win.getBounds();
    if (win.isMaximized()) win.unmaximize();
    win.setMinimumSize(320, 132);
    const area = screen.getDisplayMatching(normalBounds).workArea;
    const mb = visibleBounds(settings.miniBounds) || {width: 380, height: 150, x: area.x + area.width - 400, y: area.y + area.height - 170};
    win.setBounds(mb); win.setAlwaysOnTop(!!settings.miniOnTop || !!settings.alwaysOnTop);
  } else {
    settings.miniBounds = win.getBounds(); saveSettings();
    win.setMinimumSize(940, 620); win.setBounds(normalBounds || {width: 1280, height: 820});
    win.setAlwaysOnTop(!!settings.alwaysOnTop);
  }
  send('mini', mini);
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

/* ---------- трей, панель задач, горячие клавиши ---------- */
const img = name => nativeImage.createFromPath(path.join(ASSETS, name));
function updateTray() {
  if (!tray) return;
  const now = playerState.title ? `${playerState.title} — ${playerState.artist}` : 'Ничего не играет';
  tray.setToolTip(('Sonora\n' + now).slice(0, 127));
  tray.setContextMenu(Menu.buildFromTemplate([
    {label: now.length > 60 ? now.slice(0, 57) + '…' : now, enabled: false},
    {type: 'separator'},
    {label: playerState.playing ? 'Пауза' : 'Играть', click: () => send('cmd', 'toggle')},
    {label: 'Следующий трек', click: () => send('cmd', 'next')},
    {label: 'Предыдущий трек', click: () => send('cmd', 'prev')},
    {label: 'В избранное', click: () => send('cmd', 'like')},
    {type: 'separator'},
    {label: 'Показать Sonora', click: showWindow},
    {label: 'Мини-плеер', click: () => { showWindow(); toggleMini(); }},
    {type: 'separator'},
    {label: 'Выход', click: () => { app.quit(); }},
  ]));
}
function createTray() {
  tray = new Tray(img('tray.png'));
  tray.on('click', () => (win.isVisible() && win.isFocused() ? win.hide() : showWindow()));
  updateTray();
}
function updateThumbar() {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  if (!settings.thumbar) { win.setThumbarButtons([]); return; }
  win.setThumbarButtons([
    {tooltip: 'Предыдущий', icon: img('thumb/prev.png'), click: () => send('cmd', 'prev')},
    {tooltip: playerState.playing ? 'Пауза' : 'Играть', icon: img(playerState.playing ? 'thumb/pause.png' : 'thumb/play.png'), click: () => send('cmd', 'toggle')},
    {tooltip: 'Следующий', icon: img('thumb/next.png'), click: () => send('cmd', 'next')},
  ]);
}
function registerHotkeys() {
  globalShortcut.unregisterAll();
  if (!settings.globalHotkeys) return;
  const map = {
    'CommandOrControl+Alt+Space': 'toggle', 'CommandOrControl+Alt+Right': 'next', 'CommandOrControl+Alt+Left': 'prev',
    'CommandOrControl+Alt+Up': 'volup', 'CommandOrControl+Alt+Down': 'voldown', 'CommandOrControl+Alt+L': 'like',
  };
  for (const [acc, cmd] of Object.entries(map)) { try { globalShortcut.register(acc, () => send('cmd', cmd)); } catch (e) { /* занято */ } }
}
function applySystemSettings(p) {
  if ('alwaysOnTop' in p && win && !mini) win.setAlwaysOnTop(!!settings.alwaysOnTop);
  if (Object.keys(p).some(k => k.startsWith('discord'))) applyDiscord();
  if ('appIcon' in p && win) win.setIcon(iconFile());
  if ('startWithSystem' in p && app.isPackaged) {
    app.setLoginItemSettings({openAtLogin: !!settings.startWithSystem, args: ['--hidden']});
  }
  if ('globalHotkeys' in p) registerHotkeys();
  if ('thumbar' in p) updateThumbar();
}

/* ---------- запуск ---------- */
process.on('uncaughtException', e => { try { fs.appendFileSync(path.join(DATA, 'error.log'), new Date().toISOString() + ' ' + (e && e.stack || e) + '\n'); } catch (_) { /* нет доступа */ } });
process.on('unhandledRejection', e => { try { fs.appendFileSync(path.join(DATA, 'error.log'), new Date().toISOString() + ' ' + (e && e.stack || e) + '\n'); } catch (_) { /* нет доступа */ } });

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => { showWindow(); const f = argFiles(argv); if (f.length) send('open-files', f); });
  core = require('./native')('desktop', DATA, nativeEvent, transport);
  Promise.all([app.whenReady(),core.call('init',path.join(app.getPath('appData'),'SoundDeck'))]).then(([,init]) => {
    ({settings,account} = init);
    // разрешаем интерфейсу читать звук/обложки с CDN SoundCloud (нужно для эквалайзера и цвета обложки)
    protocol.handle('sonora', handleMedia);
    session.defaultSession.webRequest.onHeadersReceived({urls: ['https://*.sndcdn.com/*', 'https://*.soundcloud.com/*', 'https://*.soundcloud.cloud/*',
      'https://*.vkuseraudio.net/*', 'https://*.vkuseraudio.com/*', 'https://*.vk-cdn.net/*', 'https://*.userapi.com/*', 'https://*.vk.com/*', 'https://*.vk.me/*', 'https://*.mycdn.me/*']}, (d, cb) => {
      const h = d.responseHeaders || {};
      for (const k of Object.keys(h)) if (k.toLowerCase().startsWith('access-control-allow-')) delete h[k];
      h['Access-Control-Allow-Origin'] = ['*'];
      h['Access-Control-Allow-Headers'] = ['*'];
      cb({responseHeaders: h});
    });
    hostReady = restartHost().then(() => { if (account.token) sseStart(); });
    createWindow();
    createTray();
    registerHotkeys();
    applyDiscord();
  }).catch(e => { dialog.showErrorBox('Sonora', e.message); app.quit(); });
  app.on('before-quit', () => { quitting = true; });
  let flushed = false;
  app.on('will-quit', e => {
    if (flushed || !settings) return;
    e.preventDefault();
    flushed = true; sseStop(); clearTimeout(saveT);
    Promise.allSettled([core.call('saveSettings',settings),core.call('discordStop'),hosted?.close()])
      .then(() => core.close()).finally(() => app.quit());
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('activate', () => { if (settings) showWindow(); });
}
