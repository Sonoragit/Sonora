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
const rpc = require('./discord');
// ID приложения Discord, встроенный в сборку: статус работает у всех сразу после установки
const DISCORD_APP_ID = '1587912410231214226';
const DATA = app.getPath('userData');
// перенос данных из старой версии (SoundDeck), если Sonora запускается впервые
try {
  const old = path.join(app.getPath('appData'), 'SoundDeck');
  if (!fs.existsSync(path.join(DATA, 'settings.json')) && fs.existsSync(old)) {
    fs.mkdirSync(DATA, {recursive: true});
    for (const f of ['settings.json', 'library.json', 'state.json']) if (fs.existsSync(path.join(old, f))) fs.copyFileSync(path.join(old, f), path.join(DATA, f));
  }
} catch (e) { /* не критично */ }
const API = 'https://api-v2.soundcloud.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

const DEFAULTS = {
  client_id: '',
  // внешний вид
  ui: 'sonora', theme: 'warm', accent: '#ff4e80', coverAccent: true, bgMode: 'cover', progressStyle: 'line',
  zoom: 1, density: 'normal', animations: true, showStats: true, sidebarCollapsed: false, startView: 'now',
  npLayout: 'split', coverStyle: 'rounded', barStyle: 'floating', font: 'segoe', corners: 'normal', glow: true,
  bgImage: '', bgBlur: 24, bgDim: 55, eco: false, bgFit: 'cover', bgVideo: '',
  // своя тема и стиль
  cBg: '', cPanel: '', cText: '', cMuted: '', fontCustom: '', titleScale: 1, coverSize: 460,
  gradAccent: true, gradColors: ['#7b2ff7', '#f107a3', '#ff8a3d'], gradAngle: 135, gradAnim: true, solidColor: '',
  panelGlass: false, panelOpacity: 70, visualizer: 'off', visOpacity: 45, customCss: '', userThemes: [],
  // ВКонтакте
  vkToken: '', vkUser: null,
  // воспроизведение
  quality: 'auto', speed: 1, seekStep: 10, fade: true, fadeMs: 350, resume: true, skipPreviews: false,
  volume: 0.8, volumeStep: 5, autoPlayOnStart: false,
  // звук
  eqOn: false, eq: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], eqPreset: 'flat', preamp: 0, mono: false,
  // окно и система
  closeToTray: true, startWithSystem: false, startMinimized: false, alwaysOnTop: false,
  notifications: true, globalHotkeys: true, thumbar: true, miniOnTop: true,
  // загрузки
  downloadDir: '', fileTemplate: '{artist} - {title}', openAfterDownload: false,
  // служебное
  bounds: null, miniBounds: null,
  // память
  trimMemory: true, likesCount: 500,
  // Discord
  discordRpc: true, discordClientId: '', discordShowPaused: false, discordButtons: true, discordCover: true,
  // иконка окна: black — чёрная, clear — без фона
  appIcon: 'black',
  // аккаунты: адрес сервера Sonora и встроенный сервер на этом ПК
  accServer: 'http://127.0.0.1:8787', accHost: true, accShare: false, accPort: 8787, accSkip: false,
};

/* ---------- хранилище ---------- */
function readJSON(name, def) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8')); } catch (e) { return def; }
}
function writeJSON(name, obj) {
  fs.mkdirSync(DATA, {recursive: true});
  const p = path.join(DATA, name);
  fs.writeFileSync(p + '.tmp', JSON.stringify(obj, null, 1), 'utf8');
  fs.renameSync(p + '.tmp', p);
}
let settings = Object.assign({}, DEFAULTS, readJSON('settings.json', {}));
if (settings.compact === true) settings.density = 'compact';
delete settings.compact;
if (settings.quality === 'opus') settings.quality = 'auto';
if (settings.bgImage && !fs.existsSync(settings.bgImage)) settings.bgImage = '';
if (settings.bgVideo && !fs.existsSync(settings.bgVideo)) settings.bgVideo = '';
if (!Array.isArray(settings.gradColors) || settings.gradColors.length !== 3) settings.gradColors = DEFAULTS.gradColors.slice();
if (!Array.isArray(settings.userThemes)) settings.userThemes = [];
if (!Array.isArray(settings.eq) || settings.eq.length !== 10) settings.eq = DEFAULTS.eq.slice();
let saveT = null;
function saveSettings() { clearTimeout(saveT); saveT = setTimeout(() => writeJSON('settings.json', settings), 250); }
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
const art = (t, size = 't500x500') => {
  const a = t.artwork_url || (t.user || {}).avatar_url || '';
  return a ? a.replace('-large.', '-' + size + '.') : '';
};
function norm(t) {
  if (t.media) {
    t._at = Date.now(); tracks.delete(t.id); tracks.set(t.id, t);
    if (tracks.size > 1200) tracks.delete(tracks.keys().next().value);
  }
  const u = t.user || {}, codes = (t.media || {}).transcodings || [];
  return {
    id: t.id, title: t.title || 'Без названия', artist: u.username || '', artistUrl: u.permalink_url || '',
    artwork: art(t), duration: t.full_duration || t.duration || 0,
    plays: t.playback_count || 0, likes: t.likes_count || 0, genre: t.genre || '', url: t.permalink_url || '',
    waveform: t.waveform_url || '',
    downloadable: !!(t.downloadable && t.has_downloads_left !== false),
    streamable: codes.length > 0 && t.policy !== 'BLOCK', snippet: t.policy === 'SNIP',
    created: (t.created_at || '').slice(0, 10),
  };
}
async function fullTracks(items) {
  const have = new Map(items.filter(t => t.title).map(t => [t.id, t]));
  const missing = items.filter(t => !t.title).map(t => t.id);
  for (let i = 0; i < missing.length; i += 50) {
    for (const t of await sc('/tracks', {ids: missing.slice(i, i + 50).join(',')})) have.set(t.id, t);
  }
  return items.filter(t => have.has(t.id)).map(t => norm(have.get(t.id)));
}
async function getTrack(id) {
  let t = tracks.get(id);
  if (!t || Date.now() - (t._at || 0) > 20 * 60 * 1000) { t = await sc('/tracks/' + id); norm(t); }
  while (tracks.size > 1200) tracks.delete(tracks.keys().next().value);
  return t;
}

const H = {}; // обработчики вызовов из интерфейса

H.search = async ({type = 'tracks', q = '', offset = 0}) => {
  const p = {tracks: '/search/tracks', playlists: '/search/playlists_without_albums', albums: '/search/albums', users: '/search/users'}[type] || '/search/tracks';
  const res = await sc(p, {q, limit: 30, offset});
  const items = res.collection || [];
  let out;
  if (type === 'tracks') out = items.filter(t => t.kind === 'track').map(norm);
  else if (type === 'users') out = items.map(u => ({id: u.id, title: u.username, author: [u.city, u.country_code].filter(Boolean).join(', '),
    url: u.permalink_url, artwork: (u.avatar_url || '').replace('-large.', '-t500x500.'), count: u.track_count || 0, followers: u.followers_count || 0}));
  else out = items.map(x => ({id: x.id, title: x.title, author: (x.user || {}).username || '', url: x.permalink_url,
    artwork: art(x) || art((x.tracks || [{}])[0] || {}), count: x.track_count || 0}));
  return {items: out, more: !!res.next_href};
};

H.resolve = async (url) => {
  url = String(url || '').trim();
  if (!/^https?:\/\/(www\.|m\.|on\.)?soundcloud\.(com|app\.goo\.gl)/i.test(url)) throw new SCError('Вставьте ссылку на soundcloud.com.');
  if (url.includes('//on.soundcloud')) { try { url = (await http(url, {raw: true})).url; } catch (e) { /* оставим как есть */ } }
  if (isLikesUrl(url)) { const n = +(new URL(url).searchParams.get('n') || 0); return H.likes({url, limit: n || settings.likesCount || 500}); }
  const obj = await sc('/resolve', {url: url.split('?')[0]});
  if (obj.kind === 'track') return {kind: 'track', id: 't' + obj.id, title: obj.title, author: (obj.user || {}).username || '', tracks: [norm(obj)], artwork: art(obj), url: obj.permalink_url};
  if (obj.kind === 'playlist') {
    const items = await fullTracks(obj.tracks || []);
    return {kind: 'playlist', id: obj.id, title: obj.title || 'Плейлист', author: (obj.user || {}).username || '',
      url: obj.permalink_url || url, artwork: art(obj) || (items[0] ? items[0].artwork : ''), tracks: items};
  }
  if (obj.kind === 'user') {
    const res = await sc('/users/' + obj.id + '/tracks', {limit: 80});
    return {kind: 'playlist', id: 'u' + obj.id, title: 'Треки ' + (obj.username || ''), author: obj.username || '',
      url: obj.permalink_url || url, artwork: art(obj), tracks: (res.collection || []).map(norm)};
  }
  throw new SCError('Эта ссылка не ведёт на трек, плейлист или профиль.');
};

/* ---------- лайки пользователя → плейлист ---------- */
const isLikesUrl = u => /^https?:\/\/(www\.|m\.)?soundcloud\.com\/[^/?#]+\/likes(\/tracks)?\/?(\?|#|$)/i.test(u);
const noClientId = h => { try { const u = new URL(h); u.searchParams.delete('client_id'); return u.toString(); } catch (e) { return h; } };
async function collectLikes(path, limit, pick) {
  const out = [], seen = new Set();
  let next = API + path, params = {limit: 200, linked_partitioning: 1};
  for (let page = 0; next && out.length < limit && page < 30; page++) {
    const res = await sc(next, params, true);
    params = {};
    for (const it of res.collection || []) {
      const t = pick(it);
      if (!t || !t.id || seen.has(t.id)) continue;
      seen.add(t.id); out.push(t);
      if (out.length >= limit) break;
    }
    next = res.next_href ? noClientId(res.next_href) : null;
  }
  return out;
}
H.likes = async ({url, limit = 500}) => {
  let s = String(url || '').trim();
  if (!s) throw new SCError('Вставь ссылку на профиль или лайки SoundCloud.');
  if (!/^https?:\/\//i.test(s)) {
    if (/^(www\.|m\.)?soundcloud\.com\//i.test(s)) s = 'https://' + s;
    else if (/^@?[\w.-]+$/.test(s)) s = 'https://soundcloud.com/' + s.replace(/^@/, '');
  }
  if (s.includes('//on.soundcloud')) { try { s = (await http(s, {raw: true})).url; } catch (e) { /* как есть */ } }
  const m = s.match(/^https?:\/\/(?:www\.|m\.)?soundcloud\.com\/([^/?#]+)/i);
  if (!m || ['discover', 'search', 'you', 'stream', 'upload', 'charts'].includes(m[1].toLowerCase())) throw new SCError('Это не ссылка на профиль SoundCloud. Пример: soundcloud.com/имя/likes');
  const user = await sc('/resolve', {url: 'https://soundcloud.com/' + m[1]});
  if (!user || user.kind !== 'user') throw new SCError('Профиль не найден. Проверь ссылку.');
  limit = Math.max(10, Math.min(1000, +limit || 500));
  let items;
  try { items = await collectLikes('/users/' + user.id + '/track_likes', limit, it => it.track); }
  catch (e) { items = await collectLikes('/users/' + user.id + '/likes', limit, it => it.track || (it.kind === 'track' ? it : null)); }
  if (!items.length) throw new SCError((user.username || 'У пользователя') + ': лайков нет или они скрыты.');
  const list = await fullTracks(items);
  const base = (user.permalink_url || 'https://soundcloud.com/' + m[1]).replace(/\/$/, '') + '/likes';
  return {kind: 'playlist', likes: true, id: 'likes' + user.id, title: 'Лайки ' + (user.username || m[1]), author: user.username || '',
    url: limit === 500 ? base : base + '?n=' + limit, artwork: art(user), tracks: list, total: user.likes_count || 0};
};

H.stream = async (arg) => {
  const {id, skip = 0} = typeof arg === 'object' && arg ? arg : {id: arg};
  const t = await getTrack(id);
  const codes = ((t.media || {}).transcodings || []).filter(c => c.url && c.format);
  const pref = settings.quality;
  // hls.js не умеет HLS с ogg/opus внутри, поэтому такие варианты всегда в конце
  const rank = c => {
    const prog = c.format.protocol === 'progressive', mime = c.format.mime_type || '';
    const mp3 = mime.includes('mpeg'), aac = mime.includes('mp4'), ogg = mime.includes('ogg');
    if (!prog && ogg) return 50;
    if (c.snipped) return 40;
    if (pref === 'mp3') return (mp3 ? 0 : 10) + (prog ? 0 : 1);
    if (pref === 'aac') return (aac ? 0 : 10) + (prog ? 0 : 1);
    return (prog ? 0 : 2) + (mp3 ? 0 : aac ? 1 : 3);
  };
  const list = [...codes].sort((a, b) => rank(a) - rank(b)).filter(c => rank(c) < 50);
  for (let k = skip; k < list.length; k++) {
    const c = list[k];
    try {
      const res = await sc(c.url, {track_authorization: t.track_authorization || ''}, true);
      if (res && res.url) return {url: res.url, hls: c.format.protocol === 'hls', mime: c.format.mime_type, index: k, total: list.length};
    } catch (e) { /* следующий вариант */ }
  }
  tracks.delete(id);
  throw new SCError(skip ? 'Не удалось воспроизвести трек ни в одном формате.' : 'Этот трек нельзя воспроизвести в вашем регионе.');
};

H.waveform = async (url) => {
  if (!/^https:\/\/waves?\.sndcdn\.com\//.test(url || '')) return [];
  if (url.endsWith('.png')) url = url.slice(0, -4) + '.json';
  const d = JSON.parse(await http(url));
  const s = d.samples || [], h = d.height || 140, step = Math.max(1, Math.floor(s.length / 300)), out = [];
  for (let i = 0; i < s.length; i += step) out.push(Math.round(Math.max(...s.slice(i, i + step)) / h * 1000) / 1000);
  return out;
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
  const src = r.filePaths[0];
  if (fs.statSync(src).size > 40 * 1024 * 1024) throw new SCError('Файл слишком большой (больше 40 МБ).');
  for (const f of fs.readdirSync(DATA)) if (f.startsWith('background.')) { try { fs.unlinkSync(path.join(DATA, f)); } catch (e) { /* занят */ } }
  const dst = path.join(DATA, 'background' + path.extname(src).toLowerCase());
  fs.copyFileSync(src, dst);
  Object.assign(settings, {bgImage: dst, bgStamp: Date.now(), bgMode: 'image'}); saveSettings();
  return H.getSettings();
};
H.clearBackground = () => {
  if (settings.bgImage) { try { fs.unlinkSync(settings.bgImage); } catch (e) { /* нет файла */ } }
  settings.bgImage = ''; if (settings.bgMode === 'image') settings.bgMode = 'cover'; saveSettings();
  return H.getSettings();
};
H.setSettings = (patch) => {
  Object.assign(settings, patch || {}); saveSettings(); applySystemSettings(patch || {});
  return H.getSettings();
};
H.resetSettings = () => {
  const keep = {client_id: settings.client_id, bounds: settings.bounds, bgImage: settings.bgImage, bgStamp: settings.bgStamp,
    bgVideo: settings.bgVideo, bgVideoStamp: settings.bgVideoStamp, userThemes: settings.userThemes, vkToken: settings.vkToken, vkUser: settings.vkUser,
    accServer: settings.accServer, accHost: settings.accHost, accShare: settings.accShare, accPort: settings.accPort, accSkip: settings.accSkip};
  settings = Object.assign({}, DEFAULTS, keep); saveSettings(); applySystemSettings(settings);
  return H.getSettings();
};
H.getLibrary = () => {
  const lib = readJSON('library.json', null) || readJSON('library.backup.json', null) || {playlists: [], liked: []};
  lib.playlists = lib.playlists || []; lib.liked = lib.liked || []; lib.local = lib.local || []; lib.files = lib.files || [];
  for (const t of lib.files) if (t.path) t.src = mediaUrl(t.path); // путь мог смениться между версиями
  return lib;
};
H.saveLibrary = (lib) => {
  if (!lib || !Array.isArray(lib.playlists) || !Array.isArray(lib.liked)) throw new SCError('Повреждённые данные библиотеки.');
  try { if (fs.existsSync(path.join(DATA, 'library.json'))) fs.copyFileSync(path.join(DATA, 'library.json'), path.join(DATA, 'library.backup.json')); } catch (e) { /* нет копии */ }
  writeJSON('library.json', lib); return true;
};
H.getState = () => readJSON('state.json', null);
H.saveState = (st) => { writeJSON('state.json', st); return true; };
H.pickFolder = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Папка для загрузок', defaultPath: downloadDir(), properties: ['openDirectory', 'createDirectory']});
  if (r.canceled || !r.filePaths[0]) return null;
  settings.downloadDir = r.filePaths[0]; saveSettings();
  return settings.downloadDir;
};
H.exportLibrary = async () => {
  const r = await dialog.showSaveDialog(win, {title: 'Экспорт библиотеки', defaultPath: path.join(app.getPath('documents'), 'sonora-library.json'), filters: [{name: 'JSON', extensions: ['json']}]});
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, JSON.stringify(H.getLibrary(), null, 1), 'utf8');
  return true;
};
H.importLibrary = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Импорт библиотеки', filters: [{name: 'JSON', extensions: ['json']}], properties: ['openFile']});
  if (r.canceled || !r.filePaths[0]) return null;
  let inc; try { inc = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch (e) { throw new SCError('Это не файл библиотеки.'); }
  if (!inc || typeof inc !== 'object') throw new SCError('Это не файл библиотеки.');
  const lib = H.getLibrary();
  const merge = (a, b) => { const ids = new Set(a.map(x => String(x.id))); return a.concat((b || []).filter(x => !ids.has(String(x.id)))); };
  lib.playlists = merge(lib.playlists, inc.playlists); lib.liked = merge(lib.liked, inc.liked); lib.local = merge(lib.local, inc.local); lib.files = merge(lib.files, inc.files);
  writeJSON('library.json', lib);
  return lib;
};
H.clearCache = async () => { await session.defaultSession.clearCache(); tracks.clear(); return true; };
H.copy = (text) => { clipboard.writeText(String(text || '')); return true; };
H.openExternal = (url) => { if (/^https?:\/\//.test(url || '')) shell.openExternal(url); return true; };
H.openDataFolder = () => { shell.openPath(DATA); return true; };
H.player = (st) => { playerState = Object.assign(playerState, st || {}); updateTray(); updateThumbar(); rpc.update(playerState); return true; };
H.discordStatus = () => ({status: rpc.statusNow || 'off', user: rpcUser});
let rpcUser = '';
function applyDiscord() {
  rpc.configure({enabled: settings.discordRpc, clientId: String(settings.discordClientId || '').trim() || DISCORD_APP_ID, showPaused: settings.discordShowPaused,
    buttons: settings.discordButtons, showCover: settings.discordCover});
  if (playerState.title) rpc.update(playerState);
}
rpc.onStatus = (s, m) => { if (s === 'on') rpcUser = m || ''; send('discord', {status: s, user: rpcUser, msg: s === 'on' ? '' : m || ''}); };
const iconFile = () => path.join(ASSETS, settings.appIcon === 'clear' ? 'icons/clear.png' : 'icon.png');

/* ---------- аккаунты, друзья и комнаты (сервер Sonora) ---------- */
const os = require('os');
const nodeHttp = require('http');
const nodeHttps = require('https');
let account = Object.assign({token: '', user: null}, readJSON('account.json', {}));
const saveAccount = () => writeJSON('account.json', account);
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
const AUDIO_EXT = new Set(['.mp3', '.m4a', '.mp4', '.aac', '.flac', '.wav', '.ogg', '.oga', '.opus', '.webm']);
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
const VIDEO_EXT = new Set(['.mp4', '.webm', '.mkv', '.mov', '.m4v']);
const MIME = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime', '.m4v': 'video/mp4',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
};
const AUDIO_RE = /\.(mp3|m4a|mp4|aac|flac|wav|ogg|oga|opus|webm)$/i;
const mediaUrl = p => 'sonora://media/' + Buffer.from(String(p), 'utf8').toString('base64url') + path.extname(p).toLowerCase();
const COVERS = path.join(DATA, 'covers');
const sha = s => crypto.createHash('sha1').update(String(s)).digest('hex');

async function handleMedia(req) {
  try {
    const u = new URL(req.url);
    const p = Buffer.from(u.pathname.slice(1).replace(/\.[a-z0-9]+$/i, ''), 'base64url').toString('utf8');
    const ext = path.extname(p).toLowerCase();
    if (!MIME[ext]) return new Response('forbidden', {status: 403});
    const st = await fs.promises.stat(p);
    if (!st.isFile()) return new Response('not found', {status: 404});
    const size = st.size;
    const head = {'Content-Type': MIME[ext], 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache'};
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
    if (m && (m[1] || m[2])) {
      let start, end;
      if (m[1]) { start = +m[1]; end = m[2] ? Math.min(+m[2], size - 1) : size - 1; } else { start = Math.max(0, size - +m[2]); end = size - 1; }
      if (start >= size || start > end) return new Response('', {status: 416, headers: {...head, 'Content-Range': `bytes */${size}`}});
      return new Response(Readable.toWeb(fs.createReadStream(p, {start, end})), {status: 206, headers: {...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1)}});
    }
    return new Response(Readable.toWeb(fs.createReadStream(p)), {status: 200, headers: {...head, 'Content-Length': String(size)}});
  } catch (e) {
    return new Response('not found', {status: 404});
  }
}

/* ---------- теги: ID3v1/v2, FLAC, OGG/Opus, MP4/M4A ---------- */
const dec1251 = new TextDecoder('windows-1251');
// в «латинице» русские теги почти всегда на самом деле в cp1251
function decLatin(b) { for (const x of b) if (x > 0x7f) return dec1251.decode(b); return b.toString('latin1'); }
function swap16(b) { const o = Buffer.from(b.subarray(0, b.length & ~1)); o.swap16(); return o; }
function decText(enc, b) {
  let s;
  if (enc === 0) s = decLatin(b);
  else if (enc === 1) s = b[0] === 0xfe && b[1] === 0xff ? swap16(b.subarray(2)).toString('utf16le') : b[0] === 0xff && b[1] === 0xfe ? b.subarray(2).toString('utf16le') : b.toString('utf16le');
  else if (enc === 2) s = swap16(b).toString('utf16le');
  else s = b.toString('utf8');
  return s.split('\0').map(x => x.replace(/^﻿/, '').trim()).filter(Boolean)[0] || '';
}
const syncsafe = (b, o) => (b[o] & 0x7f) << 21 | (b[o + 1] & 0x7f) << 14 | (b[o + 2] & 0x7f) << 7 | (b[o + 3] & 0x7f);
function deUnsync(b) { const o = []; for (let i = 0; i < b.length; i++) { o.push(b[i]); if (b[i] === 0xff && b[i + 1] === 0) i++; } return Buffer.from(o); }
function imgMime(b, fallback) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.toString('latin1', 0, 3) === 'GIF') return 'image/gif';
  return fallback || 'image/jpeg';
}
const ID3KEYS = {TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album', TCON: 'genre', TCO: 'genre',
  TYER: 'year', TDRC: 'year', TYE: 'year', TPE2: 'albumArtist', TP2: 'albumArtist'};

function parseID3v2(buf, out) {
  const ver = buf[3], flags = buf[5];
  let data = buf, pos = 10, end = Math.min(buf.length, 10 + syncsafe(buf, 6));
  if (flags & 0x80 && ver < 4) { data = Buffer.concat([buf.subarray(0, 10), deUnsync(buf.subarray(10, end))]); end = data.length; }
  if (flags & 0x40) pos += ver === 4 ? syncsafe(data, 10) : data.readUInt32BE(10) + 4;
  const hdr = ver === 2 ? 6 : 10;
  while (pos + hdr <= end) {
    const id = data.toString('latin1', pos, pos + (ver === 2 ? 3 : 4));
    const size = ver === 2 ? data.readUIntBE(pos + 3, 3) : ver === 4 ? syncsafe(data, pos + 4) : data.readUInt32BE(pos + 4);
    if (!/^[A-Z0-9]{3,4}$/.test(id) || size <= 0 || pos + hdr + size > end) break;
    let f = data.subarray(pos + hdr, pos + hdr + size);
    pos += hdr + size;
    if (ver === 4) {
      const fl = data[pos - size - 1];
      if (fl & 0x0c) continue; // сжатые/зашифрованные кадры пропускаем
      if (fl & 0x01) f = f.subarray(4);
      if (fl & 0x02) f = deUnsync(f);
    }
    const key = ID3KEYS[id];
    if (key) { if (!out[key]) out[key] = decText(f[0], f.subarray(1)); continue; }
    if (id === 'APIC' || id === 'PIC') {
      const enc = f[0]; let i, mime;
      if (id === 'PIC') { mime = f.toString('latin1', 1, 4).toUpperCase() === 'PNG' ? 'image/png' : 'image/jpeg'; i = 4; }
      else { const z = f.indexOf(0, 1); if (z < 0) continue; mime = f.toString('latin1', 1, z); i = z + 1; }
      const type = f[i++];
      if (enc === 1 || enc === 2) { while (i + 1 < f.length && !(f[i] === 0 && f[i + 1] === 0)) i += 2; i += 2; }
      else { while (i < f.length && f[i] !== 0) i++; i++; }
      const img = f.subarray(i);
      if (img.length > 100 && (!out.cover || (type === 3 && out.coverType !== 3))) { out.cover = {data: img, mime: imgMime(img, mime)}; out.coverType = type; }
    }
  }
}
function parseVorbis(b, out) {
  let p = 0; const vlen = b.readUInt32LE(p); p += 4 + vlen;
  const n = b.readUInt32LE(p); p += 4;
  const map = {TITLE: 'title', ARTIST: 'artist', ALBUM: 'album', GENRE: 'genre', DATE: 'year', ALBUMARTIST: 'albumArtist'};
  for (let k = 0; k < n && p + 4 <= b.length; k++) {
    const len = b.readUInt32LE(p); p += 4;
    if (p + len > b.length) break;
    const s = b.toString('utf8', p, p + len); p += len;
    const eq = s.indexOf('='); if (eq < 0) continue;
    const key = s.slice(0, eq).toUpperCase(), val = s.slice(eq + 1).trim();
    if (map[key] && !out[map[key]]) out[map[key]] = val;
    if (key === 'METADATA_BLOCK_PICTURE' && !out.cover) { try { parseFlacPicture(Buffer.from(val, 'base64'), out); } catch (e) { /* битая картинка */ } }
  }
}
function parseFlacPicture(b, out) {
  let p = 4; const ml = b.readUInt32BE(p); p += 4; const mime = b.toString('latin1', p, p + ml); p += ml;
  const dl = b.readUInt32BE(p); p += 4 + dl + 16; const len = b.readUInt32BE(p); p += 4;
  const img = b.subarray(p, p + len);
  if (img.length > 100) out.cover = {data: img, mime: imgMime(img, mime)};
}
async function readAt(fh, pos, len) { const b = Buffer.alloc(len); const {bytesRead} = await fh.read(b, 0, len, pos); return b.subarray(0, bytesRead); }

async function readTags(file) {
  const out = {};
  const fh = await fs.promises.open(file, 'r');
  try {
    const size = (await fh.stat()).size;
    let head = await readAt(fh, 0, 10), off = 0;
    if (head.toString('latin1', 0, 3) === 'ID3') {
      const tagLen = Math.min(10 + syncsafe(head, 6), 24 * 1024 * 1024);
      try { parseID3v2(await readAt(fh, 0, tagLen), out); } catch (e) { /* кривой тег */ }
      off = 10 + syncsafe(head, 6) + (head[5] & 0x10 ? 10 : 0);
      head = await readAt(fh, off, 12);
    }
    const magic = head.toString('latin1', 0, 4);
    if (magic === 'fLaC') {
      let p = off + 4;
      for (let guard = 0; guard < 64 && p < size; guard++) {
        const h = await readAt(fh, p, 4); if (h.length < 4) break;
        const last = h[0] & 0x80, type = h[0] & 0x7f, len = h.readUIntBE(1, 3);
        if (type === 0) { const b = await readAt(fh, p + 4, 18); const rate = b.readUIntBE(10, 3) >> 4; const total = (b[13] & 0x0f) * 2 ** 32 + b.readUInt32BE(14); if (rate) out.duration = Math.round(total / rate * 1000); }
        else if (type === 4) { try { parseVorbis(await readAt(fh, p + 4, Math.min(len, 1 << 20)), out); } catch (e) { /* ок */ } }
        else if (type === 6 && !out.cover && len < 16 * 1024 * 1024) { try { parseFlacPicture(await readAt(fh, p + 4, len), out); } catch (e) { /* ок */ } }
        p += 4 + len; if (last) break;
      }
    } else if (magic === 'OggS') {
      const b = await readAt(fh, 0, Math.min(size, 512 * 1024));
      let i = b.indexOf('OpusTags'); if (i >= 0) i += 8; else { i = b.indexOf(Buffer.from('\x03vorbis', 'latin1')); if (i >= 0) i += 7; }
      if (i >= 0) { try { parseVorbis(stripOggPages(b, i), out); } catch (e) { /* ок */ } }
    } else if (head.toString('latin1', 4, 8) === 'ftyp') {
      await parseMp4(fh, size, out);
    }
    if (!out.title || !out.artist) {
      const t = await readAt(fh, Math.max(0, size - 128), 128);
      if (t.toString('latin1', 0, 3) === 'TAG') {
        const f = (a, b) => decLatin(t.subarray(a, b)).replace(/\0.*$/s, '').trim();
        out.title = out.title || f(3, 33); out.artist = out.artist || f(33, 63); out.album = out.album || f(63, 93);
      }
    }
    out.size = size;
  } finally { await fh.close(); }
  return out;
}
// убирает заголовки страниц OGG из середины блока комментариев
function stripOggPages(b, from) {
  const parts = []; let p = from;
  for (;;) {
    const n = b.indexOf('OggS', p);
    if (n < 0) { parts.push(b.subarray(p)); break; }
    parts.push(b.subarray(p, n));
    const segs = b[n + 26]; p = n + 27 + segs;
    if (p > b.length) break;
  }
  return Buffer.concat(parts);
}
async function parseMp4(fh, size, out) {
  let p = 0, moov = null;
  for (let guard = 0; guard < 200 && p + 8 <= size; guard++) {
    const h = await readAt(fh, p, 16); let len = h.readUInt32BE(0); const type = h.toString('latin1', 4, 8); let hl = 8;
    if (len === 1) { len = Number(h.readBigUInt64BE(8)); hl = 16; } else if (len === 0) len = size - p;
    if (len < 8) break;
    if (type === 'moov') { if (len < 64 * 1024 * 1024) moov = await readAt(fh, p + hl, len - hl); break; }
    p += len;
  }
  if (!moov) return;
  const kids = (b, cb) => { let i = 0; while (i + 8 <= b.length) { let l = b.readUInt32BE(i); const t = b.toString('latin1', i + 4, i + 8); if (l === 0) l = b.length - i; if (l < 8 || i + l > b.length) break; cb(t, b.subarray(i + 8, i + l)); i += l; } };
  const map = {'©nam': 'title', '©ART': 'artist', '©alb': 'album', '©gen': 'genre', '©day': 'year', aART: 'albumArtist'};
  kids(moov, (t, b) => {
    if (t === 'mvhd') { const v = b[0]; const scale = v ? b.readUInt32BE(20) : b.readUInt32BE(12); const dur = v ? Number(b.readBigUInt64BE(24)) : b.readUInt32BE(16); if (scale) out.duration = Math.round(dur / scale * 1000); }
    if (t !== 'udta') return;
    kids(b, (t2, b2) => {
      if (t2 !== 'meta') return;
      kids(b2.subarray(4), (t3, b3) => {
        if (t3 !== 'ilst') return;
        kids(b3, (key, item) => kids(item, (dt, d) => {
          if (dt !== 'data') return;
          const val = d.subarray(8);
          if (key === 'covr' && !out.cover && val.length > 100) out.cover = {data: val, mime: imgMime(val)};
          else if (map[key] && !out[map[key]]) out[map[key]] = val.toString('utf8').trim();
        }));
      });
    });
  });
}

// «01. Исполнитель - Название.mp3» → исполнитель и название
function fromFileName(file) {
  let n = path.basename(file, path.extname(file)).replace(/_/g, ' ').replace(/^\s*\d{1,3}\s*[.\-)]\s*/, '').trim();
  const m = n.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return m ? {artist: m[1].trim(), title: m[2].trim()} : {artist: '', title: n};
}
async function saveCover(file, cover) {
  if (!cover || !cover.data || cover.data.length > 12 * 1024 * 1024) return '';
  await fs.promises.mkdir(COVERS, {recursive: true});
  const ext = {'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif'}[cover.mime] || '.jpg';
  const dst = path.join(COVERS, sha(file).slice(0, 16) + ext);
  await fs.promises.writeFile(dst, cover.data);
  return mediaUrl(dst) + '?v=' + Date.now().toString(36);
}
async function localTrack(file) {
  let tags = {};
  try { tags = await readTags(file); } catch (e) { /* без тегов */ }
  const guess = fromFileName(file);
  let artwork = '';
  try { artwork = await saveCover(file, tags.cover); } catch (e) { /* без обложки */ }
  if (!artwork) { // cover.jpg / folder.jpg рядом с файлом
    for (const n of ['cover', 'folder', 'front', 'Cover', 'Folder', 'Front', 'albumart', 'AlbumArt']) for (const e of ['.jpg', '.jpeg', '.png', '.webp']) {
      const c = path.join(path.dirname(file), n + e);
      if (!artwork && fs.existsSync(c)) artwork = mediaUrl(c);
    }
  }
  return {
    id: 'f' + sha(file).slice(0, 14), source: 'local', path: file, src: mediaUrl(file),
    title: tags.title || guess.title || 'Без названия', artist: tags.artist || tags.albumArtist || guess.artist || 'Неизвестный исполнитель',
    album: tags.album || '', genre: tags.genre || '', year: String(tags.year || '').slice(0, 4), artwork, duration: tags.duration || 0,
    plays: 0, likes: 0, url: '', artistUrl: '', waveform: '', downloadable: false, streamable: true, snippet: false,
    created: '', added: Date.now(), size: tags.size || 0,
  };
}
async function walk(dir, out, depth = 0) {
  if (depth > 10 || out.length >= 8000) return;
  let ents; try { ents = await fs.promises.readdir(dir, {withFileTypes: true}); } catch (e) { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$')) await walk(p, out, depth + 1);
    else if (e.isFile() && AUDIO_RE.test(e.name)) out.push(p);
    if (out.length >= 8000) return;
  }
}
H.addPaths = async (paths) => {
  const files = [];
  for (const p of paths || []) {
    try { const st = await fs.promises.stat(p); if (st.isDirectory()) await walk(p, files); else if (AUDIO_RE.test(p)) files.push(p); } catch (e) { /* нет файла */ }
  }
  const out = [];
  for (const f of [...new Set(files)]) out.push(await localTrack(f));
  return out;
};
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
H.filesExist = (paths) => (paths || []).map(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
H.pickCover = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Обложка трека', properties: ['openFile'], filters: [{name: 'Изображения', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif']}]});
  if (r.canceled || !r.filePaths[0]) return null;
  const src = r.filePaths[0];
  await fs.promises.mkdir(COVERS, {recursive: true});
  const dst = path.join(COVERS, 'u' + sha(src + Date.now()).slice(0, 15) + path.extname(src).toLowerCase());
  await fs.promises.copyFile(src, dst);
  return mediaUrl(dst);
};
const argFiles = argv => (argv || []).slice(1).filter(a => !a.startsWith('-') && AUDIO_RE.test(a) && fs.existsSync(a));
let pendingOpen = argFiles(process.argv);
H.pendingFiles = async () => { const p = pendingOpen; pendingOpen = []; return p.length ? H.addPaths(p) : []; };

/* ---------- фон: видео, перетаскивание картинки, темы ---------- */
async function setBgImageFrom(src) {
  if (fs.statSync(src).size > 40 * 1024 * 1024) throw new SCError('Файл слишком большой (больше 40 МБ).');
  for (const f of fs.readdirSync(DATA)) if (f.startsWith('background.')) { try { fs.unlinkSync(path.join(DATA, f)); } catch (e) { /* занят */ } }
  const dst = path.join(DATA, 'background' + path.extname(src).toLowerCase());
  fs.copyFileSync(src, dst);
  Object.assign(settings, {bgImage: dst, bgStamp: Date.now(), bgMode: 'image'}); saveSettings();
}
async function setBgVideoFrom(src) {
  if (fs.statSync(src).size > 400 * 1024 * 1024) throw new SCError('Видео слишком большое (больше 400 МБ).');
  for (const f of fs.readdirSync(DATA)) if (f.startsWith('background-video.')) { try { fs.unlinkSync(path.join(DATA, f)); } catch (e) { /* занят */ } }
  const dst = path.join(DATA, 'background-video' + path.extname(src).toLowerCase());
  await fs.promises.copyFile(src, dst);
  Object.assign(settings, {bgVideo: dst, bgVideoStamp: Date.now(), bgMode: 'video'}); saveSettings();
}
H.pickBackgroundVideo = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Видео для фона', properties: ['openFile'], filters: [{name: 'Видео', extensions: ['mp4', 'webm', 'mkv', 'mov', 'm4v']}]});
  if (r.canceled || !r.filePaths[0]) return null;
  await setBgVideoFrom(r.filePaths[0]);
  return H.getSettings();
};
H.clearBackgroundVideo = () => {
  if (settings.bgVideo) { try { fs.unlinkSync(settings.bgVideo); } catch (e) { /* нет файла */ } }
  settings.bgVideo = ''; if (settings.bgMode === 'video') settings.bgMode = 'cover'; saveSettings();
  return H.getSettings();
};
H.setBackgroundFrom = async (src) => {
  const ext = path.extname(src || '').toLowerCase();
  if (IMAGE_EXT.has(ext)) await setBgImageFrom(src);
  else if (VIDEO_EXT.has(ext)) await setBgVideoFrom(src);
  else throw new SCError('Это не картинка и не видео.');
  return H.getSettings();
};
H.exportTheme = async (theme) => {
  const name = safeName((theme && theme.name) || 'Моя тема');
  const r = await dialog.showSaveDialog(win, {title: 'Экспорт темы', defaultPath: path.join(app.getPath('documents'), name + '.sonora-theme.json'), filters: [{name: 'Тема Sonora', extensions: ['json']}]});
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, JSON.stringify({sonoraTheme: 1, ...theme}, null, 1), 'utf8');
  return true;
};
H.importTheme = async () => {
  const r = await dialog.showOpenDialog(win, {title: 'Импорт темы', properties: ['openFile'], filters: [{name: 'Тема Sonora', extensions: ['json']}]});
  if (r.canceled || !r.filePaths[0]) return null;
  let t; try { t = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch (e) { throw new SCError('Это не файл темы.'); }
  if (!t || typeof t !== 'object' || !t.values || typeof t.values !== 'object') throw new SCError('Это не файл темы Sonora.');
  return {name: String(t.name || path.basename(r.filePaths[0]).replace(/\.sonora-theme\.json$|\.json$/i, '')).slice(0, 60), values: t.values};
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
function vkThumb(o) {
  const t = (o && (o.thumb || (o.thumbs || [])[0])) || o || {};
  return t.photo_600 || t.photo_300 || t.photo_270 || t.photo_135 || '';
}
function vkNorm(a) {
  const key = `${a.owner_id}_${a.id}`;
  if (a.url) vkUrls.set(key, {url: a.url, at: Date.now()});
  return {
    id: 'vk' + key, source: 'vk', vkId: key + (a.access_key ? '_' + a.access_key : ''),
    title: a.title || 'Без названия', artist: a.artist || '', album: (a.album || {}).title || '', artistUrl: '',
    artwork: vkThumb(a.album), duration: (a.duration || 0) * 1000, plays: 0, likes: 0, genre: '',
    url: `https://vk.com/audio${key}`, waveform: '', downloadable: false, streamable: !a.content_restricted, snippet: false, created: '',
  };
}
async function vkAll(params, cap = 10000) {
  const out = []; let total = Infinity;
  while (out.length < Math.min(total, cap)) {
    const r = await vk('audio.get', {...params, count: 1000, offset: out.length});
    total = r.count || 0; const items = r.items || [];
    if (!items.length) break;
    out.push(...items);
  }
  return out.map(vkNorm);
}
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
H.vkMy = async () => {
  const me = settings.vkUser || (await vkSaveToken(settings.vkToken));
  const tracks = await vkAll({owner_id: me.id});
  return {kind: 'vk', id: 'vkmy', title: 'Мои аудиозаписи', author: me.name, artwork: me.photo, tracks, vk: `https://vk.com/audios${me.id}`};
};
H.vkPlaylists = async (owner) => {
  const me = settings.vkUser || (await vkSaveToken(settings.vkToken));
  const r = await vk('audio.getPlaylists', {owner_id: owner || me.id, count: 200});
  return (r.items || []).map(p => ({id: p.id, owner_id: p.owner_id, access_key: p.access_key || '', title: p.title || 'Плейлист',
    author: (p.main_artists || []).map(a => a.name).join(', ') || (p.original ? 'Добавленный' : 'Мой'), count: p.count || 0, artwork: vkThumb(p.photo || (p.thumbs || [])[0])}));
};
async function vkPlaylist(owner, id, key) {
  let info = {};
  try { info = await vk('audio.getPlaylistById', {owner_id: owner, playlist_id: id, ...(key ? {access_key: key} : {})}); } catch (e) { /* без шапки */ }
  const tracks = await vkAll({owner_id: owner, album_id: id, ...(key ? {access_key: key} : {})});
  return {kind: 'vk', id: `vkpl${owner}_${id}`, title: info.title || 'Плейлист ВКонтакте', author: (info.main_artists || []).map(a => a.name).join(', '),
    artwork: vkThumb(info.photo || (info.thumbs || [])[0]) || (tracks[0] || {}).artwork || '', tracks, vk: `https://vk.com/music/playlist/${owner}_${id}${key ? '_' + key : ''}`};
}
H.vkPlaylist = ({owner_id, id, access_key}) => vkPlaylist(owner_id, id, access_key);
H.vkSearch = async (q) => {
  const r = await vk('audio.search', {q: String(q || ''), count: 200, auto_complete: 1, sort: 2});
  return {kind: 'vk', id: 'vksearch', title: 'Поиск ВКонтакте: ' + q, author: '', artwork: '', tracks: (r.items || []).map(vkNorm)};
};
H.vkResolve = async (url) => {
  const s = decodeURIComponent(String(url || '').trim());
  if (!/(^|\/\/|\.)vk\.(com|ru)\/|^vk\.(com|ru)/i.test(s) && !/audio_playlist|music\/(playlist|album)/.test(s)) throw new SCError('Вставь ссылку на vk.com.');
  let m = s.match(/audio_playlist(-?\d+)_(\d+)(?:[_/]([a-z0-9]+))?/i) || s.match(/music\/(?:playlist|album)\/(-?\d+)_(\d+)(?:_([a-z0-9]+))?/i);
  if (m) return vkPlaylist(m[1], m[2], m[3]);
  m = s.match(/audios(-?\d+)/);
  if (m) return {kind: 'vk', id: 'vka' + m[1], title: 'Аудиозаписи', author: '', artwork: '', tracks: await vkAll({owner_id: m[1]}), vk: s};
  m = s.match(/audio(-?\d+_\d+(?:_[a-z0-9]+)?)/i);
  if (m) {
    const r = await vk('audio.getById', {audios: m[1]});
    const tracks = (r || []).map(vkNorm);
    if (!tracks.length) throw new SCError('Трек недоступен.');
    return {kind: 'vk', id: 'vkt' + m[1], title: tracks[0].title, author: tracks[0].artist, artwork: tracks[0].artwork, tracks, vk: s};
  }
  m = s.match(/vk\.(?:com|ru)\/([a-z0-9_.]+)/i);
  if (m) {
    const r = await vk('utils.resolveScreenName', {screen_name: m[1]});
    if (!r || !r.object_id) throw new SCError('Страница не найдена.');
    const owner = r.type === 'user' ? r.object_id : -r.object_id;
    return {kind: 'vk', id: 'vka' + owner, title: 'Аудиозаписи ' + m[1], author: m[1], artwork: '', tracks: await vkAll({owner_id: owner}), vk: s};
  }
  throw new SCError('Эта ссылка не ведёт на плейлист, альбом, трек или страницу ВКонтакте.');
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
require('./extras')({H, net, shell, getSettings: () => settings, downloadDir, downloads, pushDownloads, safeName, getTrack, sc, SCError, DATA, UA});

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
  else if (a === 'quit') { quitting = true; app.quit(); }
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
    {label: 'Выход', click: () => { quitting = true; app.quit(); }},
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
  app.whenReady().then(() => {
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
  });
  app.on('before-quit', () => { quitting = true; rpc.destroy(); sseStop(); if (hosted) try { hosted.close(); } catch (e) { /* ок */ } writeJSON('settings.json', settings); });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('activate', showWindow);
}
