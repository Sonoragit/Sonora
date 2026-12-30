'use strict';
/*
 * Sonora Server — аккаунты, профили, друзья и комнаты «Слушать вместе».
 * Без внешних зависимостей: только встроенные модули Node.js (18+).
 *
 * Запуск отдельно (например, на VPS):   node server/sonora-server.js
 *   PORT=8787  HOST=0.0.0.0  DATA=./sonora-data
 * Или встроенно — Sonora сама поднимает сервер, если включено «Запускать сервер на этом ПК».
 *
 * Обмен — JSON по HTTP, события в реальном времени — Server-Sent Events (GET /events).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VERSION = '1.0.0';
const LIMITS = {
  login: [3, 24], name: 40, bio: 300, password: [6, 128],
  avatar: 600 * 1024, banner: 2.5 * 1024 * 1024, body: 4 * 1024 * 1024,
  showcase: 8, roomMembers: 12, chat: 500, chatKeep: 120, queue: 300,
};

function start(opts = {}) {
  const port = +opts.port || 8787;
  const host = opts.host || '127.0.0.1';
  const dataDir = opts.dataDir || path.join(process.cwd(), 'sonora-data');
  const log = opts.log || (() => {});
  fs.mkdirSync(dataDir, {recursive: true});
  const DB_FILE = path.join(dataDir, 'db.json');

  /* ---------- хранилище ---------- */
  let db = {users: {}, sessions: {}};
  try { db = Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))); } catch (e) { /* новая база */ }
  let saveT = null;
  const save = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      try { fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db)); fs.renameSync(DB_FILE + '.tmp', DB_FILE); } catch (e) { log('save error', e); }
    }, 400);
  };
  const flush = () => { clearTimeout(saveT); try { fs.writeFileSync(DB_FILE, JSON.stringify(db)); } catch (e) { /* нет доступа */ } };

  const byLogin = login => Object.values(db.users).find(u => u.login === String(login || '').toLowerCase());
  const uid = () => crypto.randomBytes(9).toString('base64url');
  const hashPass = (pass, salt) => crypto.scryptSync(String(pass), salt, 64).toString('hex');

  /* ---------- присутствие и реальное время ---------- */
  const streams = new Map();    // userId -> Set(res)
  const status = new Map();     // userId -> {track, playing, at}
  const rooms = new Map();      // roomId -> room
  const userRoom = new Map();   // userId -> roomId

  const online = id => (streams.get(id)?.size || 0) > 0;
  function push(id, ev, data) {
    const set = streams.get(id); if (!set) return;
    const msg = `event: ${ev}\ndata: ${JSON.stringify(Object.assign({now: Date.now()}, data))}\n\n`;
    for (const res of set) { try { res.write(msg); } catch (e) { /* закрыт */ } }
  }
  const pushFriends = (u, ev, data) => { for (const f of u.friends) push(f, ev, data); };

  /* ---------- представления пользователя ---------- */
  function light(u, viewer) {
    if (!u) return null;
    const isFriend = viewer && (viewer.id === u.id || u.friends.includes(viewer.id));
    const st = status.get(u.id);
    const rid = userRoom.get(u.id);
    return {
      id: u.id, login: u.login, name: u.name, avatar: u.avatar || '', color: u.color || '',
      online: online(u.id), lastSeen: u.lastSeen || 0,
      status: isFriend && st && online(u.id) ? st : null,
      room: isFriend && rid && rooms.get(rid) ? {id: rid, name: rooms.get(rid).name, count: rooms.get(rid).members.length} : null,
    };
  }
  function relation(me, u) {
    if (me.id === u.id) return 'self';
    if (me.friends.includes(u.id)) return 'friend';
    if (me.inReq.includes(u.id)) return 'incoming';
    if (me.outReq.includes(u.id)) return 'outgoing';
    return 'none';
  }
  function full(u, me) {
    const rel = relation(me, u);
    return Object.assign(light(u, me), {
      bio: u.bio || '', banner: u.banner || '', created: u.created, showcase: u.showcase || [],
      friendsCount: u.friends.length, relation: rel,
      friends: u.friends.slice(0, 24).map(id => light(db.users[id], me)).filter(Boolean),
      mutual: rel === 'self' ? 0 : u.friends.filter(id => me.friends.includes(id)).length,
    });
  }
  const meView = u => Object.assign(full(u, u), {incoming: u.inReq.length});

  /* ---------- комнаты ---------- */
  function roomView(r, me) {
    return {
      id: r.id, code: r.code, name: r.name, host: r.host, open: r.open, created: r.created,
      members: r.members.map(id => light(db.users[id], me || db.users[id])).filter(Boolean),
      state: r.state, chat: r.chat.slice(-60),
    };
  }
  function roomBroadcast(r, ev, data, except) { for (const m of r.members) if (m !== except) push(m, ev, data); }
  const roomChanged = r => { for (const m of r.members) push(m, 'room', {room: roomView(r, db.users[m])}); };
  function leaveRoom(userId, silent) {
    const rid = userRoom.get(userId); if (!rid) return;
    userRoom.delete(userId);
    const r = rooms.get(rid); if (!r) return;
    r.members = r.members.filter(m => m !== userId);
    if (!r.members.length) { rooms.delete(rid); }
    else {
      if (r.host === userId) r.host = r.members[0];
      const u = db.users[userId];
      if (!silent && u) sysMsg(r, `${u.name} вышел(а) из комнаты`);
      roomChanged(r);
    }
    const u = db.users[userId]; if (u) pushFriends(u, 'presence', {user: null, id: userId});
  }
  function sysMsg(r, text) {
    const msg = {id: uid(), sys: true, text, at: Date.now()};
    r.chat.push(msg); if (r.chat.length > LIMITS.chatKeep) r.chat.splice(0, r.chat.length - LIMITS.chatKeep);
    roomBroadcast(r, 'chat', {roomId: r.id, msg});
  }
  const newCode = () => { let c; do { c = Array.from(crypto.randomBytes(6), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join(''); } while ([...rooms.values()].some(r => r.code === c)); return c; };

  /* ---------- проверки ---------- */
  class Bad extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  function img(v, max, what) {
    if (v === '' || v === null) return '';
    if (typeof v !== 'string' || !/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v)) throw new Bad(`${what}: нужен файл PNG, JPG, WEBP или GIF`);
    if (v.length > max * 1.37) throw new Bad(`${what}: файл слишком большой`);
    return v;
  }
  function track(t) {
    if (!t || typeof t !== 'object') return null;
    const out = {};
    for (const k of ['id', 'title', 'artist', 'artwork', 'url', 'artistUrl', 'source', 'vkId', 'genre', 'album', 'waveform']) if (t[k] != null) out[k] = str(t[k], 600);
    for (const k of ['duration', 'plays', 'likes']) if (t[k] != null && isFinite(+t[k])) out[k] = +t[k];
    for (const k of ['snippet', 'downloadable', 'streamable']) if (t[k] != null) out[k] = !!t[k];
    return out.id ? out : null;
  }
  const hit = new Map();
  function rate(key, n, ms) {
    const now = Date.now(), a = (hit.get(key) || []).filter(x => now - x < ms);
    a.push(now); hit.set(key, a);
    if (a.length > n) throw new Bad('Слишком много попыток, подожди минуту', 429);
  }

  /* ---------- маршруты ---------- */
  const R = [];
  const route = (method, pattern, auth, fn) => R.push({method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), auth, fn});

  route('GET', '/ping', false, () => ({name: 'sonora-server', version: VERSION, users: Object.keys(db.users).length}));

  route('POST', '/auth/register', false, ({body, ip}) => {
    rate('reg:' + ip, 8, 3600e3);
    const login = str(body.login, 64).toLowerCase(), name = str(body.name, LIMITS.name) || str(body.login, LIMITS.name);
    if (!/^[a-z0-9_.]+$/.test(login) || login.length < LIMITS.login[0] || login.length > LIMITS.login[1]) throw new Bad('Логин: 3–24 символа, латиница, цифры, _ и .');
    if (String(body.password || '').length < LIMITS.password[0]) throw new Bad('Пароль — минимум 6 символов');
    if (String(body.password).length > LIMITS.password[1]) throw new Bad('Слишком длинный пароль');
    if (byLogin(login)) throw new Bad('Этот логин уже занят');
    const salt = crypto.randomBytes(16).toString('hex');
    const colors = ['#ff4e80', '#f76b15', '#f5a524', '#30a46c', '#12a594', '#3e9bff', '#6e56cf', '#d6409f', '#e0705a'];
    const u = {id: uid(), login, name, bio: '', avatar: '', banner: '', color: colors[crypto.randomInt(colors.length)],
      salt, hash: hashPass(body.password, salt), created: Date.now(), lastSeen: Date.now(), friends: [], inReq: [], outReq: [], showcase: []};
    db.users[u.id] = u;
    const token = crypto.randomBytes(32).toString('base64url');
    db.sessions[token] = {uid: u.id, at: Date.now()};
    save();
    return {token, user: meView(u)};
  });

  route('POST', '/auth/login', false, ({body, ip}) => {
    rate('login:' + ip, 12, 60e3);
    const u = byLogin(str(body.login, 64));
    if (!u || hashPass(body.password || '', u.salt) !== u.hash) throw new Bad('Неверный логин или пароль', 401);
    const token = crypto.randomBytes(32).toString('base64url');
    db.sessions[token] = {uid: u.id, at: Date.now()};
    save();
    return {token, user: meView(u)};
  });

  route('POST', '/auth/logout', true, ({token, me}) => { delete db.sessions[token]; leaveRoom(me.id); save(); return true; });

  route('GET', '/me', true, ({me}) => meView(me));

  route('PATCH', '/me', true, ({me, body}) => {
    if ('name' in body) { const n = str(body.name, LIMITS.name); if (!n) throw new Bad('Имя не может быть пустым'); me.name = n; }
    if ('bio' in body) me.bio = str(body.bio, LIMITS.bio);
    if ('color' in body) me.color = /^#[0-9a-f]{6}$/i.test(body.color) ? body.color : me.color;
    if ('avatar' in body) me.avatar = img(body.avatar, LIMITS.avatar, 'Аватарка');
    if ('banner' in body) me.banner = img(body.banner, LIMITS.banner, 'Баннер');
    if ('showcase' in body) me.showcase = (Array.isArray(body.showcase) ? body.showcase : []).map(track).filter(Boolean).slice(0, LIMITS.showcase);
    save();
    pushFriends(me, 'presence', {id: me.id, user: null});
    const r = rooms.get(userRoom.get(me.id)); if (r) roomChanged(r);
    return meView(me);
  });

  route('POST', '/me/password', true, ({me, body, token}) => {
    if (hashPass(body.old || '', me.salt) !== me.hash) throw new Bad('Текущий пароль неверный');
    if (String(body.password || '').length < LIMITS.password[0]) throw new Bad('Новый пароль — минимум 6 символов');
    me.salt = crypto.randomBytes(16).toString('hex'); me.hash = hashPass(body.password, me.salt);
    for (const [t, s] of Object.entries(db.sessions)) if (s.uid === me.id && t !== token) delete db.sessions[t]; // выходим на остальных устройствах
    save(); return true;
  });

  route('GET', '/users/search', true, ({me, query}) => {
    const q = str(query.get('q'), 40).toLowerCase().replace(/^@/, '');
    if (!q) return [];
    return Object.values(db.users).filter(u => u.id !== me.id && (u.login.includes(q) || u.name.toLowerCase().includes(q)))
      .sort((a, b) => (b.login === q) - (a.login === q) || a.login.localeCompare(b.login)).slice(0, 30)
      .map(u => Object.assign(light(u, me), {relation: relation(me, u)}));
  });

  route('GET', '/users/:id', true, ({me, params}) => {
    const u = db.users[params.id] || byLogin(params.id);
    if (!u) throw new Bad('Пользователь не найден', 404);
    return full(u, me);
  });

  route('GET', '/friends', true, ({me}) => ({
    friends: me.friends.map(id => light(db.users[id], me)).filter(Boolean)
      .sort((a, b) => (b.online - a.online) || (!!b.status?.playing - !!a.status?.playing) || a.name.localeCompare(b.name)),
    incoming: me.inReq.map(id => light(db.users[id], me)).filter(Boolean),
    outgoing: me.outReq.map(id => light(db.users[id], me)).filter(Boolean),
  }));

  const target = body => { const u = db.users[body.id] || byLogin(body.login); if (!u) throw new Bad('Пользователь не найден', 404); return u; };
  const drop = (arr, id) => { const i = arr.indexOf(id); if (i >= 0) arr.splice(i, 1); };

  route('POST', '/friends/request', true, ({me, body}) => {
    const u = target(body);
    if (u.id === me.id) throw new Bad('Это ты :)');
    if (me.friends.includes(u.id)) throw new Bad('Вы уже друзья');
    if (me.inReq.includes(u.id)) return acceptFriend(me, u); // встречная заявка — сразу дружим
    if (!me.outReq.includes(u.id)) { me.outReq.push(u.id); u.inReq.push(me.id); }
    save();
    push(u.id, 'friends', {type: 'request', from: light(me, u)});
    return {relation: 'outgoing'};
  });
  function acceptFriend(me, u) {
    drop(me.inReq, u.id); drop(u.outReq, me.id); drop(me.outReq, u.id); drop(u.inReq, me.id);
    if (!me.friends.includes(u.id)) me.friends.push(u.id);
    if (!u.friends.includes(me.id)) u.friends.push(me.id);
    save();
    push(u.id, 'friends', {type: 'accepted', from: light(me, u)});
    push(me.id, 'friends', {type: 'sync'});
    return {relation: 'friend'};
  }
  route('POST', '/friends/accept', true, ({me, body}) => {
    const u = target(body);
    if (!me.inReq.includes(u.id)) throw new Bad('Заявки нет');
    return acceptFriend(me, u);
  });
  route('POST', '/friends/decline', true, ({me, body}) => {
    const u = target(body);
    drop(me.inReq, u.id); drop(u.outReq, me.id); drop(me.outReq, u.id); drop(u.inReq, me.id);
    save(); push(u.id, 'friends', {type: 'sync'});
    return {relation: 'none'};
  });
  route('POST', '/friends/remove', true, ({me, body}) => {
    const u = target(body);
    drop(me.friends, u.id); drop(u.friends, me.id);
    save(); push(u.id, 'friends', {type: 'sync'});
    return {relation: 'none'};
  });

  route('POST', '/presence', true, ({me, body}) => {
    const st = {track: track(body.track), playing: !!body.playing, at: Date.now()};
    status.set(me.id, st.track ? st : null);
    for (const f of me.friends) { const fu = db.users[f]; if (fu) push(f, 'presence', {id: me.id, user: light(me, fu)}); }
    return true;
  });

  /* ---------- комнаты ---------- */
  const myRoom = (me, id) => {
    const r = rooms.get(id);
    if (!r || !r.members.includes(me.id)) throw new Bad('Комната не найдена или ты в ней не состоишь', 404);
    return r;
  };
  function joinRoom(me, r) {
    if (r.members.includes(me.id)) return roomView(r, me);
    if (r.members.length >= LIMITS.roomMembers) throw new Bad('В комнате нет мест');
    leaveRoom(me.id);
    r.members.push(me.id); userRoom.set(me.id, r.id);
    r.invited.delete(me.id);
    sysMsg(r, `${me.name} присоединился(ась)`);
    roomChanged(r);
    pushFriends(me, 'presence', {id: me.id, user: null});
    return roomView(r, me);
  }

  route('POST', '/rooms', true, ({me, body}) => {
    leaveRoom(me.id);
    const r = {id: uid(), code: newCode(), name: str(body.name, 60) || `Комната ${me.name}`, host: me.id, open: body.open !== false,
      members: [me.id], invited: new Set(), created: Date.now(), chat: [], state: null};
    rooms.set(r.id, r); userRoom.set(me.id, r.id);
    pushFriends(me, 'presence', {id: me.id, user: null});
    return roomView(r, me);
  });
  route('GET', '/rooms/current', true, ({me}) => { const r = rooms.get(userRoom.get(me.id)); return r ? roomView(r, me) : null; });
  route('POST', '/rooms/join', true, ({me, body}) => {
    const code = str(body.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const r = body.id ? rooms.get(body.id) : [...rooms.values()].find(x => x.code === code);
    if (!r) throw new Bad('Комната не найдена — проверь код', 404);
    const friendInside = r.members.some(m => me.friends.includes(m));
    if (body.id && !r.invited.has(me.id) && !friendInside) throw new Bad('Нужно приглашение или код комнаты', 403);
    return joinRoom(me, r);
  });
  route('POST', '/rooms/:id/leave', true, ({me, params}) => { if (userRoom.get(me.id) === params.id) leaveRoom(me.id); return true; });
  route('POST', '/rooms/:id/invite', true, ({me, params, body}) => {
    const r = myRoom(me, params.id), u = target(body);
    if (!me.friends.includes(u.id)) throw new Bad('Позвать можно только друга');
    if (r.members.includes(u.id)) throw new Bad('Уже в комнате');
    r.invited.add(u.id);
    push(u.id, 'invite', {room: {id: r.id, name: r.name, code: r.code, count: r.members.length}, from: light(me, u)});
    return true;
  });
  route('PATCH', '/rooms/:id', true, ({me, params, body}) => {
    const r = myRoom(me, params.id);
    if (r.host !== me.id) throw new Bad('Это может только хозяин комнаты', 403);
    if ('name' in body) r.name = str(body.name, 60) || r.name;
    if ('open' in body) r.open = !!body.open;
    if (body.host && r.members.includes(body.host)) r.host = body.host;
    if (body.kick && body.kick !== me.id && r.members.includes(body.kick)) {
      push(body.kick, 'kicked', {roomId: r.id}); leaveRoom(body.kick, true); sysMsg(r, 'Участник удалён из комнаты');
    }
    roomChanged(r);
    return roomView(r, me);
  });
  route('POST', '/rooms/:id/state', true, ({me, params, body}) => {
    const r = myRoom(me, params.id);
    if (!r.open && r.host !== me.id) throw new Bad('Управляет только хозяин комнаты', 403);
    const prev = r.state || {};
    const st = {
      track: track(body.track), playing: !!body.playing, pos: Math.max(0, +body.pos || 0), at: Date.now(), by: me.id,
      idx: Number.isInteger(body.idx) ? body.idx : (prev.idx ?? 0), rev: (prev.rev || 0) + 1,
      queue: Array.isArray(body.queue) ? body.queue.slice(0, LIMITS.queue).map(track).filter(Boolean) : (prev.queue || []),
      qrev: Array.isArray(body.queue) ? (prev.qrev || 0) + 1 : (prev.qrev || 0),
    };
    r.state = st;
    const withQueue = Array.isArray(body.queue);
    for (const m of r.members) push(m, 'roomState', {roomId: r.id, state: withQueue ? st : Object.assign({}, st, {queue: undefined})});
    return {rev: st.rev, at: st.at};
  });
  route('POST', '/rooms/:id/chat', true, ({me, params, body}) => {
    const r = myRoom(me, params.id);
    rate('chat:' + me.id, 20, 10e3);
    const text = str(body.text, LIMITS.chat); if (!text) throw new Bad('Пустое сообщение');
    const msg = {id: uid(), uid: me.id, name: me.name, avatar: me.avatar || '', color: me.color, text, at: Date.now(), track: track(body.track)};
    r.chat.push(msg); if (r.chat.length > LIMITS.chatKeep) r.chat.splice(0, r.chat.length - LIMITS.chatKeep);
    roomBroadcast(r, 'chat', {roomId: r.id, msg});
    return msg;
  });

  /* ---------- HTTP ---------- */
  function auth(req, query) {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : query.get('token') || '';
    const s = db.sessions[token]; const me = s && db.users[s.uid];
    if (!me) throw new Bad('Нужно войти заново', 401);
    return {token, me};
  }
  function readBody(req) {
    return new Promise((res, rej) => {
      let size = 0; const chunks = [];
      req.on('data', c => { size += c.length; if (size > LIMITS.body) { rej(new Bad('Слишком большой запрос', 413)); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { if (!chunks.length) return res({}); try { res(JSON.parse(Buffer.concat(chunks).toString('utf8')) || {}); } catch (e) { rej(new Bad('Неверный JSON')); } });
      req.on('error', rej);
    });
  }
  const send = (res, code, obj) => {
    const b = JSON.stringify(obj);
    res.writeHead(code, {'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(b), 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store'});
    res.end(b);
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), query = url.searchParams;
    // за nginx/Caddy все клиенты приходят с IP прокси — берём настоящий из X-Forwarded-For (TRUST_PROXY=1)
    const fwd = process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
    const ip = fwd || req.socket.remoteAddress || '';
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS'});
      return res.end();
    }
    try {
      if (req.method === 'GET' && url.pathname === '/events') {
        const {me} = auth(req, query);
        res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*', 'X-Accel-Buffering': 'no'});
        res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({now: Date.now(), me: meView(me)})}\n\n`);
        const wasOnline = online(me.id);
        if (!streams.has(me.id)) streams.set(me.id, new Set());
        streams.get(me.id).add(res);
        if (!wasOnline) for (const f of me.friends) { const fu = db.users[f]; if (fu) push(f, 'presence', {id: me.id, user: light(me, fu)}); }
        const ping = setInterval(() => { try { res.write(`: ping ${Date.now()}\n\n`); } catch (e) { /* закрыт */ } }, 20000);
        req.on('close', () => {
          clearInterval(ping);
          const set = streams.get(me.id); if (set) { set.delete(res); if (!set.size) streams.delete(me.id); }
          if (!online(me.id)) {
            me.lastSeen = Date.now(); save();
            // даём 20 секунд на переподключение, потом выходим из комнаты
            setTimeout(() => {
              if (online(me.id)) return;
              status.delete(me.id); leaveRoom(me.id);
              for (const f of me.friends) { const fu = db.users[f]; if (fu) push(f, 'presence', {id: me.id, user: light(me, fu)}); }
            }, 20000);
          }
        });
        return;
      }
      const r = R.find(x => x.method === req.method && x.re.test(url.pathname));
      if (!r) throw new Bad('Не найдено', 404);
      const ctx = {params: url.pathname.match(r.re).groups || {}, query, ip, body: {}};
      if (req.method !== 'GET') ctx.body = await readBody(req);
      if (r.auth) Object.assign(ctx, auth(req, query));
      if (ctx.me) ctx.me.lastSeen = Date.now();
      const data = await r.fn(ctx);
      send(res, 200, {ok: true, data, now: Date.now()});
    } catch (e) {
      if (!(e instanceof Bad)) log('error', e);
      // ИСПРАВЛЕНО: у системных ошибок e.code — строка ('ECONNRESET'), writeHead с ней падал и мог уронить сервер
      const code = e instanceof Bad && Number.isInteger(e.code) ? e.code : 500;
      try { if (!res.headersSent && !res.destroyed) send(res, code, {ok: false, error: e instanceof Bad ? e.message : 'Ошибка сервера', now: Date.now()}); } catch (_) { /* клиент ушёл */ }
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      log(`Sonora Server ${VERSION} слушает ${host}:${port}, данные: ${dataDir}`);
      resolve({
        port, host, server,
        close: () => new Promise(r => { flush(); for (const set of streams.values()) for (const res of set) { try { res.end(); } catch (e) { /* ок */ } } server.close(() => r()); }),
      });
    });
  });
}

module.exports = {start, VERSION};

if (require.main === module) {
  // ИСПРАВЛЕНО: отдельный сервер (VPS) не должен падать из-за одной случайной ошибки
  process.on('unhandledRejection', e => console.error(new Date().toISOString(), 'unhandledRejection', e));
  process.on('uncaughtException', e => console.error(new Date().toISOString(), 'uncaughtException', e));
  start({port: process.env.PORT || 8787, host: process.env.HOST || '0.0.0.0', dataDir: process.env.DATA || path.join(__dirname, 'sonora-data'), log: (...a) => console.log(new Date().toISOString(), ...a)})
    .catch(e => { console.error('Не удалось запустить сервер:', e.message); process.exit(1); });
}
