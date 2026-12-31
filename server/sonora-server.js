'use strict';
// Electron owns only the lifetime of the Rust server. Its stdin closing
// stops the listener even if the desktop process exits unexpectedly.
const {spawn} = require('node:child_process');
const {join} = require('node:path');
const {createInterface} = require('node:readline');
const {binary} = require('../native');
const VERSION = require('../package.json').version;

function start(opts={}) {
  const host=opts.host || '127.0.0.1';
  const folder=opts.dataDir || join(process.cwd(),'sonora-data');
  const log=opts.log || (()=>{});
  const child=spawn(binary,['host',folder],{
    env:{...process.env, HOST:host, PORT:String(opts.port ?? 8787)},
    windowsHide:true,stdio:'pipe'
  });
  let stopped=false, diagnostics='';
  const done=new Promise(resolve=>child.once('close',resolve));
  function close(){
    if(!stopped){stopped=true;child.stdin.end();}
    return done;
  }
  child.stderr.setEncoding('utf8').on('data',chunk=>{
    diagnostics=(diagnostics+chunk).slice(-4096);
    log('error',chunk);
  });
  child.stdin.on('error',()=>close());
  return new Promise((resolve,reject)=>{
    child.once('error',reject);
    done.then(code=>{
      const err=new Error(diagnostics.trim() || 'Sonora Server exited ('+code+')');
      if(diagnostics.includes('EADDRINUSE')) err.code='EADDRINUSE';
      reject(err);
      if(!stopped) log('error',err.message);
    });
    createInterface({input:child.stdout}).once('line',line=>{
      try {
        const {ready,port}=JSON.parse(line);
        if(!ready || !port) throw Error('Sonora Server did not bind a port');
        log('Sonora Server',VERSION,host,port);
        resolve({host,port,close,done});
      } catch(e) {close();reject(e);}
    });
  });
}
module.exports={start,VERSION};
if(require.main===module){
  start({host:process.env.HOST || '0.0.0.0',port:process.env.PORT || 8787,
    dataDir:process.env.DATA || join(__dirname,'sonora-data'),log:console.log})
    .then(({done})=>done.then(code=>{process.exitCode=code ?? 1;}))
    .catch(e=>{console.error(e.message);process.exitCode=1;});
}
