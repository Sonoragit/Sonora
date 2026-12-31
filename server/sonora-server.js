'use strict';
// HTTP/SSE transport and Node's native scrypt provider. Domain state lives in Rust.
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const scrypt = require('node:util').promisify(crypto.scrypt);
const native = require('../native');
const VERSION = '1.0.0';
const uid = () => crypto.randomBytes(9).toString('base64url');

async function credentials(core, request) {
  const {path, body} = request;
  const password = String(body.password || ''), old = String(body.old || '');
  delete body.password;
  delete body.old;
  const salt = await core.call('prepare', request);
  if (path !== '/auth/login') {
    if (password.length < 6) throw Error('Пароль — минимум 6 символов');
    if (password.length > 128) throw Error('Слишком длинный пароль');
  }
  if (path === '/me/password') request.old = (await scrypt(old, salt, 64)).toString('hex');
  request.salt = path === '/auth/login' ? salt : crypto.randomBytes(16).toString('hex');
  request.hash = (await scrypt(password, request.salt, 64)).toString('hex');
  request.key = crypto.randomBytes(32).toString('base64url');
  request.color = crypto.randomInt(9);
}
async function readBody(req) {
  let total = 0;
  const chunks = [];
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    total += chunk.length;
    if (total > 4194304) { req.resume(); throw Error('413:Слишком большой запрос'); }
    chunks.push(chunk);
  }
  if (!total) return {};
  try {
    const obj = JSON.parse(Buffer.concat(chunks).toString());
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
  } catch {}
  throw Error('Неверный JSON');
}
async function start(opts = {}) {
  const host = opts.host || '127.0.0.1', port = Number(opts.port ?? 8787);
  const data = opts.dataDir || path.join(process.cwd(),'sonora-data');
  const log = opts.log || (() => {});
  const streams = new Map(), expiry = new Map();
  const event = (ev, body) => 'event: ' + ev + '\ndata: ' + JSON.stringify({now:Date.now(), ...body}) + '\n\n';
  const core = native('server', data, (id,ev,body) => {
    const frame = event(ev,body);
    for (const res of streams.get(id) || []) {
      if (res.writableLength > 16777216) res.destroy();
      else res.write(frame);
    }
  });
  await core.ready;
  let closing = false;
  function subscribe(res, me, connection, token) {
    const id = me.id;
    clearTimeout(expiry.get(id)); expiry.delete(id);
    if (!streams.has(id)) streams.set(id,new Set());
    streams.get(id).add(res);
    res.session = token;
    const timer = setInterval(() => res.write(': ping ' + Date.now() + '\n\n'),20000);
    function disconnect() {
      clearInterval(timer);
      streams.get(id)?.delete(res);
      if (!streams.get(id)?.size) streams.delete(id);
      if (closing) return;
      core.call('disconnect',{uid:id,connection}).then(last => {
        if (!last || closing || streams.has(id)) return;
        expiry.set(id,setTimeout(() => {
          expiry.delete(id);
          core.call('expire',{uid:id}).catch(log);
        },20000));
      }).catch(log);
    }
    if (res.destroyed) return disconnect();
    res.once('close',disconnect);
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','X-Accel-Buffering':'no','Connection':'keep-alive'});
    res.write('retry: 3000\n' + event('hello',{me}));
  }
  const server = http.createServer(async (req,res) => {
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Cache-Control','no-store');
    if (req.method === 'OPTIONS') {
      res.writeHead(204,{'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET, POST, PATCH, OPTIONS'});
      return res.end();
    }
    function send(code,obj) {
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify({...obj,now:Date.now()}));
    }
    try {
      const url = new URL(req.url,'http://localhost'), method = req.method;
      const path = url.pathname, auth = req.headers.authorization || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : url.searchParams.get('token') || '';
      const forwarded = process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-for']?.split(',')[0].trim();
      const request = {method,path,token,ip:forwarded || req.socket.remoteAddress,q:url.searchParams.get('q'),
        body: method === 'GET' ? {} : await readBody(req),uid:uid(),connection:uid()};
      if (method === 'POST' && ['/auth/register','/auth/login','/me/password'].includes(path)) await credentials(core,request);
      if (path === '/rooms') request.code = Array.from(crypto.randomBytes(6),n => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n%32]).join('');
      const result = await core.call('request',request);
      if (method === 'GET' && path === '/events') return subscribe(res,result.me,request.connection,token);
      if (method === 'POST' && ['/auth/logout','/me/password'].includes(path)) {
        for (const group of streams.values()) {
          const own = [...group].some(client => client.session === token);
          for (const client of group) {
            if (path === '/auth/logout' ? client.session === token : own && client.session !== token) client.end();
          }
        }
      }
      send(200,{ok:true,data:result});
    } catch (e) {
      const match = /^([45]\d\d):(.*)$/.exec(e.message);
      if (!res.headersSent) send(match ? +match[1] : 400,{ok:false,error:match ? match[2] : e.message});
    }
  });
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(port,host,() => { server.off('error',reject); resolve(); });
  }).catch(async e => { await core.close(); throw e; });
  function close() {
    if (closing) return core.done;
    closing = true;
    for (const t of expiry.values()) clearTimeout(t);
    for (const set of streams.values()) for (const res of set) res.end();
    server.close();
    server.closeAllConnections();
    return core.close();
  }
  core.done.then(() => { if (!closing) { log('error: server core stopped'); close(); process.exitCode = 1; } });
  log('Sonora Server',VERSION,host,server.address().port);
  return {server,host,port:server.address().port,close};
}
module.exports = {start,VERSION};
if (require.main === module) start({port:process.env.PORT || 8787,host:process.env.HOST || '0.0.0.0',
  dataDir:process.env.DATA || path.join(__dirname,'sonora-data'),log:console.log})
  .catch(e => { console.error(e.message); process.exitCode = 1; });
