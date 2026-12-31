'use strict';
const {spawn} = require('node:child_process');
const {join} = require('node:path');
const readline = require('node:readline');

const {pipeline} = require('node:stream/promises');
const name = process.platform === 'win32' ? 'sonora-core.exe' : 'sonora-core';
const base = __dirname.endsWith('app.asar') ? process.resourcesPath : join(__dirname, 'target', 'release');
const binary = join(base, name);

// One long-lived child per data directory. No shell, TCP port or per-track spawn.
module.exports = function native(mode, dir, emit = () => {}, request) {
  const child = spawn(binary, [mode, dir], {windowsHide:true, stdio:['pipe','pipe','inherit']});
  let seq = 0, closed = false, accept, reject;
  const ready = new Promise((ok, fail) => { accept = ok; reject = fail; });
  const pending = new Map();
  function fail(err) {
    closed = true;
    reject(err);
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  }
  child.on('error', fail);
  child.stdin.on('error', fail);
  const done = new Promise(resolve => child.once('close', code => {
    fail(new Error('Sonora core stopped (' + code + ')'));
    resolve();
  }));
  readline.createInterface({input:child.stdout, crlfDelay:Infinity}).on('line', line => {
    let msg;
    try { msg = JSON.parse(line); } catch (e) { fail(e); child.kill(); return; }
    if (msg.ready) return accept();
    if (msg.notify) return emit(msg.notify,msg.data);
    if (msg.request) {
      const send = payload => {
        if (!closed) child.stdin.write(JSON.stringify({reply:msg.id,...payload}) + '\n');
      };
      Promise.resolve().then(() => request(msg.request,msg.args))
        .then(data => send({data}), e => send({error:e.message}));
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) return p.reject(new Error(msg.error));
    for (const ev of msg.events || []) emit(...ev);
    p.resolve(msg.data);
  });
  async function call(op, data) {
    await ready;
    if (closed) throw new Error('Sonora core unavailable');
    const id = ++seq;
    const line = JSON.stringify({id,op,data}) + '\n';
    return new Promise((resolve,reject) => {
      pending.set(id,{resolve,reject});
      child.stdin.write(line);
    });
  }
  return {call, ready, done, close() { closed = true; child.stdin.end(); return done; }};
};

// Flush a separate binary stream with backpressure. A failed source never
// sends the final frame, so a partially transmitted file cannot be published.
module.exports.exportFile = async function exportFile(folder, options, chunks, cover = null, progress) {
  const {artist,title,album,genre,url,id} = options.track;
  const header = Buffer.from(JSON.stringify({...options,track:{artist,title,album,genre,url,id},coverSize:cover?.length || 0}) + '\n');
  const child = spawn(binary, ['export',folder], {windowsHide:true, stdio:'pipe'});
  let out='', errors='';
  child.stdout.setEncoding('utf8').on('data',chunk=>{out+=chunk;});
  child.stderr.setEncoding('utf8').on('data',chunk=>{errors+=chunk;});
  const result = new Promise((accept,fail) => {
    child.once('error',fail);
    child.once('close',code => {
      if (code !== 0) return fail(new Error(errors.trim() || 'Ошибка записи файла'));
      try { accept(JSON.parse(out)); } catch(e) { fail(e); }
    });
  });
  async function* frames() {
    yield header;
    if (cover?.length) yield cover;
    for await (const part of chunks) {
      if (!part.byteLength) continue;
      const size = Buffer.allocUnsafe(4);
      size.writeUInt32BE(part.byteLength);
      yield size;
      yield part;
      if (progress) progress(part.byteLength);
    }
    yield Buffer.alloc(4);
  }
  const pump = pipeline(frames(),child.stdin);
  const [sent, received] = await Promise.allSettled([pump,result]);
  if (sent.status === 'rejected' && !['EPIPE','ERR_STREAM_PREMATURE_CLOSE','ERR_STREAM_DESTROYED'].includes(sent.reason.code)) throw sent.reason;
  if (received.status === 'rejected') throw received.reason;
  return received.value;
};
