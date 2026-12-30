'use strict';
// Discord Rich Presence без сторонних пакетов: говорим с клиентом Discord напрямую
// через его локальный канал (named pipe на Windows, unix-сокет на Linux/macOS).
const net = require('net');
const path = require('path');

const OP = {HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4};

function pipePath(i) {
  if (process.platform === 'win32') return '\\\\?\\pipe\\discord-ipc-' + i;
  const dir = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || process.env.TEMP || '/tmp';
  return path.join(dir.replace(/\/$/, ''), 'discord-ipc-' + i);
}
function encode(op, data) {
  const json = Buffer.from(JSON.stringify(data), 'utf8');
  const head = Buffer.alloc(8);
  head.writeUInt32LE(op, 0); head.writeUInt32LE(json.length, 4);
  return Buffer.concat([head, json]);
}
const cut = (s, n) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const pad2 = s => (s.length < 2 ? s + '  ' : s); // Discord не принимает строки короче 2 символов

class DiscordRPC {
  constructor() {
    this.clientId = ''; this.enabled = false; this.opts = {};
    this.sock = null; this.ready = false; this.buf = Buffer.alloc(0);
    this.state = null; this.lastSent = ''; this.timer = null; this.retry = null;
    this.legacy = false; // старый клиент Discord без новых полей активности
    this.nonce = 0; this.lastAt = 0;
    this.onStatus = () => {};
  }

  configure({enabled, clientId, showPaused, buttons, showCover}) {
    const id = String(clientId || '').trim();
    const changed = id !== this.clientId;
    this.enabled = !!enabled && /^\d{15,22}$/.test(id);
    this.opts = {showPaused: !!showPaused, buttons: buttons !== false, showCover: showCover !== false};
    if (changed) { this.clientId = id; this.disconnect(); }
    if (!this.enabled) { this.disconnect(); this.status('off'); return; }
    if (!this.sock) this.connect(0);
    else this.schedule(true);
  }

  status(s, msg) { this.statusNow = s; try { this.onStatus(s, msg); } catch (e) { /* ок */ } }

  connect(i) {
    clearTimeout(this.retry);
    if (!this.enabled) return;
    if (i > 9) { this.status('nodiscord'); this.retry = setTimeout(() => this.connect(0), 20000); return; }
    const sock = net.createConnection(pipePath(i));
    let opened = false;
    sock.once('connect', () => {
      opened = true; this.sock = sock; this.buf = Buffer.alloc(0);
      sock.write(encode(OP.HANDSHAKE, {v: 1, client_id: this.clientId}));
    });
    sock.on('data', d => this.read(d));
    sock.on('error', () => { if (!opened) { sock.destroy(); this.connect(i + 1); } });
    sock.on('close', () => {
      if (!opened) return;
      const was = this.sock === sock;
      if (was) { this.sock = null; this.ready = false; this.lastSent = ''; }
      if (was && this.enabled) { this.status('reconnect'); this.retry = setTimeout(() => this.connect(0), 15000); }
    });
  }

  disconnect() {
    clearTimeout(this.retry); clearTimeout(this.timer);
    if (this.sock) { try { this.sock.write(encode(OP.CLOSE, {})); } catch (e) { /* ок */ } this.sock.destroy(); }
    this.sock = null; this.ready = false; this.lastSent = '';
  }

  read(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 8) {
      const op = this.buf.readUInt32LE(0), len = this.buf.readUInt32LE(4);
      if (this.buf.length < 8 + len) return;
      let msg = {};
      try { msg = JSON.parse(this.buf.slice(8, 8 + len).toString('utf8')); } catch (e) { /* битый кадр */ }
      this.buf = this.buf.slice(8 + len);
      this.handle(op, msg);
    }
  }

  handle(op, msg) {
    if (op === OP.PING) { try { this.sock.write(encode(OP.PONG, msg)); } catch (e) { /* ок */ } return; }
    if (op === OP.CLOSE) {
      // чаще всего — неверный ID приложения
      this.status('badid', msg.message || ''); this.enabled = false; this.disconnect(); return;
    }
    if (msg.evt === 'READY') { this.ready = true; this.status('on', (msg.data && msg.data.user && msg.data.user.username) || ''); this.schedule(true); return; }
    if (msg.evt === 'ERROR' && msg.cmd === 'SET_ACTIVITY') {
      if (!this.legacy) { this.legacy = true; this.lastSent = ''; this.schedule(true); } // повтор без новых полей
    }
  }

  // state: {title, artist, playing, artwork, url, duration (мс), position (мс), source}
  update(state) {
    this.state = Object.assign({}, state, {at: Date.now()});
    this.schedule(false);
  }

  // Discord разрешает ~5 обновлений за 20 секунд — копим изменения и шлём не чаще раза в 4 с
  schedule(force) {
    if (!this.ready) return;
    clearTimeout(this.timer);
    const wait = Math.max(force ? 300 : 900, 4000 - (Date.now() - this.lastAt));
    this.timer = setTimeout(() => this.flush(), wait);
  }

  activity() {
    const s = this.state;
    if (!s || !s.title) return null;
    if (!s.playing && !this.opts.showPaused) return null;
    const a = {
      type: 2, // «Слушает»
      details: pad2(cut(s.title, 128)),
      state: pad2(cut(s.artist || 'Sonora', 128)),
      assets: {large_image: 'logo', large_text: 'Sonora'},
      instance: false,
    };
    if (this.opts.showCover && /^https:\/\//i.test(s.artwork || '')) {
      a.assets.large_image = s.artwork; a.assets.large_text = cut(s.album || s.title, 128);
    }
    if (s.playing && s.duration > 0) {
      const now = s.at - (s.position || 0);
      a.timestamps = {start: Math.round(now), end: Math.round(now + s.duration)};
    } else if (!s.playing) {
      a.state = pad2(cut('⏸ ' + (s.artist || 'На паузе'), 128));
    }
    if (this.opts.buttons && /^https:\/\/(www\.|m\.)?soundcloud\.com\//i.test(s.url || '')) {
      a.buttons = [{label: 'Слушать на SoundCloud', url: s.url.slice(0, 512)}];
    }
    if (!this.legacy) a.status_display_type = 2; // в списке участников — «Слушает <трек>», а не имя приложения
    else { delete a.status_display_type; delete a.type; }
    return a;
  }

  flush() {
    if (!this.ready || !this.sock) return;
    const act = this.activity();
    // сравниваем без «плавающих» отметок времени, чтобы не слать одно и то же
    const key = JSON.stringify(act && Object.assign({}, act, {timestamps: act.timestamps && {s: Math.round(act.timestamps.start / 3000)}}));
    if (key === this.lastSent) return;
    this.lastSent = key; this.lastAt = Date.now();
    const frame = {cmd: 'SET_ACTIVITY', args: {pid: process.pid}, nonce: String(++this.nonce)};
    if (act) frame.args.activity = act;
    try { this.sock.write(encode(OP.FRAME, frame)); } catch (e) { /* канал закрылся — переподключимся */ }
  }

  clear() { this.state = null; this.schedule(true); }
  destroy() { this.enabled = false; if (this.ready && this.sock) { this.state = null; this.lastSent = '?'; this.flush(); } this.disconnect(); }
}

module.exports = new DiscordRPC();
