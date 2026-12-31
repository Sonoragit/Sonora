'use strict';
const {spawn} = require('node:child_process');
const {join} = require('node:path');
const readline = require('node:readline');

// One long-lived child per data directory. No shell, TCP port or per-track spawn.
module.exports = function native(mode, dir, emit = () => {}, request) {
  const name = process.platform === 'win32' ? 'sonora-core.exe' : 'sonora-core';
  const base = __dirname.endsWith('app.asar') ? process.resourcesPath : join(__dirname, 'target', 'release');
  const child = spawn(join(base, name), [mode, dir], {windowsHide:true, stdio:['pipe','pipe','inherit']});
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
