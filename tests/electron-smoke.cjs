'use strict';
// Run with Electron from the source tree. Never use the listener's real
// settings, media library, RPC credentials or server database.
const {app,dialog,globalShortcut} = require('electron');
const checkSettings = require('./settings-ui.cjs');
const fs = require('node:fs');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const dir = fs.mkdtempSync(join(tmpdir(),'sonora-e2e-'));
app.setPath('userData',dir);
app.setPath('sessionData',dir);
app.commandLine.appendSwitch('mute-audio');
app.disableHardwareAcceleration();
fs.writeFileSync(join(dir,'settings.json'),JSON.stringify({
  accHost:false,accSkip:true,discordRpc:false,discordClientId:'invalid',
  globalHotkeys:false,closeToTray:false,
  animations:false,resume:false,startView:'library',bounds:{x:0,y:0,width:943,height:800}
}));

// Three seconds of silent mono PCM for exercising media delivery and seeking.
const file=join(dir,'Проверка — Тишина.wav');
const wav=Buffer.alloc(44+3*16000);
wav.write('RIFF');
wav.writeUInt32LE(wav.length-8,4);
wav.write('WAVEfmt ',8);
wav.writeUInt32LE(16,16);
wav.writeUInt16LE(1,20);
wav.writeUInt16LE(1,22);
wav.writeUInt32LE(8000,24);
wav.writeUInt32LE(16000,28);
wav.writeUInt16LE(2,32);
wav.writeUInt16LE(16,34);
wav.write('data',36);
wav.writeUInt32LE(wav.length-44,40);
fs.writeFileSync(file,wav);

// Keep system shortcuts available to other programs.
globalShortcut.register=()=>true;

// Use isolated paths instead of interactive native pickers. All file I/O
// (including theme and library export/import) goes through the real core.
const folder=join(dir,'downloads');
fs.mkdirSync(folder);
const library=join(dir,'library-test.json'), theme=join(dir,'theme-test.json');
const picks=new Map([
  ['Папка для загрузок',folder],
  ['Фоновое изображение',join(__dirname,'../assets/icon.png')],
  ['Импорт библиотеки',library],['Импорт темы',theme]
]);
dialog.showOpenDialog=async (_win,{title})=>{
  if (!picks.has(title)) throw Error('Unexpected picker: '+title);
  return {canceled:false,filePaths:[picks.get(title)]};
};
dialog.showSaveDialog=async (_win,{title})=>{
  if (!['Экспорт библиотеки','Экспорт темы'].includes(title)) throw Error('Unexpected save dialog');
  return {canceled:false,filePath:title==='Экспорт темы' ? theme : library};
};

async function exercise(file,base,folder,checkSettings) {
  const select = q=>document.querySelector(q);
  const errors=[];
  window.addEventListener('error',e=>errors.push(e.message));
  window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));

  async function until(test,step) {
    for(let i=0;i<200;i++){
      if(errors.length) throw Error(step+' — '+errors.join(' | '));
      if(test()) return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error('Timeout: '+step+' '+select('#toast')?.textContent);
  }
  await until(()=>select('#libNew'),'load library');
  const response=await window.sd.call('addPaths',[file]);
  if(!response.ok || response.data.length!==1 || response.data[0].title!=='Тишина') throw Error('scan failed');
  const [track]=response.data;
  const audio=select('#audio');
  audio.muted=true;
  // Exercise the actual renderer handlers instead of substituting an audio mock.
  addTracksToFiles([track],false);
  await until(()=>select('#filesList .track [data-act=play]'),'render files');
  const filter=select('#filesFilter');
  filter.value='нет такого файла';
  filter.dispatchEvent(new Event('input'));
  await until(()=>select('#filesList .empty') && S.lists.files.length===0,'no matching files');
  filter.value='ТИШИНА';
  filter.dispatchEvent(new Event('input'));
  await until(()=>select('#filesList .track [data-act=play]') && S.lists.files[0]===track,'cached file index');
  select('#filesList .track [data-act=play]').click();
  await until(()=>audio.readyState>=2 && audio.currentTime>0 && !audio.paused,'PCM playback');
  audio.pause();
  audio.currentTime=1.5;
  await until(()=>!audio.seeking && Math.abs(audio.currentTime-1.5)<.1,'seek');
  Extra.show();
  await until(()=>select('#immTitle').textContent==='Тишина' && select('#immPlay svg'),'cover mode');
  select('#immClose').click();
  select('nav [data-view=now]').click();
  await until(()=>select('#npQueue .track.playing'),'queue');
  select('#npQueue [data-act=like]').click();
  select('nav [data-view=library]').click();
  await until(()=>select('#libraryBody [data-open=liked]')?.textContent.includes('1 трек'),'favorites');
  select('#libraryBody [data-open=liked]').click();
  await until(()=>select('#libraryBody .track')?.textContent.includes('Тишина'),'playlist');
  select('nav [data-view=settings]').click();
  await until(()=>select('#settingsBody [data-set]'),'settings');
  await until(()=>select('[data-tcard="preset:5"]') && select('.uicard.on'),'appearance options');
  await checkSettings(select,until,folder);
  select('[data-tcard="preset:5"]').click();
  await until(()=>document.body.dataset.theme==='amoled' && select('[data-set="theme"]')?.value==='amoled','apply preset');
  const snapshot=await window.sd.call('theme',{kind:'save',name:'Тест'});
  if(!snapshot.ok || snapshot.data.values.theme!=='amoled' || 'vkToken' in snapshot.data.values) throw Error('theme data');
  const setup=await window.sd.call('accSetServer',base);
  if (!setup.ok || setup.data.server!==base) throw Error('isolated server setup failed');
  await until(()=>select('#settingsBody [data-acc=login]'),'account controls');
  select('#settingsBody [data-acc=login]').click();
  await until(()=>select('#authForm'),'login form');
  select('#authForm [data-am=register]').click();
  await until(()=>select('#authForm [name=password2]'),'register form');
  select('#authForm [data-am=login]').click();
  await until(()=>select('#authForm [name=login]') && !select('#authForm [name=password2]'),'return to login');
  select('#authForm [name=login]').value='offline';
  select('#authForm [name=password]').value='local-test';
  select('#authGo').click();
  await until(()=>select('#auth').classList.contains('hidden'),'login');
  select('nav [data-view=friends]').click();
  await until(()=>select('#friendsBody [data-ftab=requests]'),'friends');
  select('#friendsBody [data-user]').click();
  await until(()=>select('#profileBody .pf-name h1')?.textContent==='Тест <профиль>','escaped profile');
  select('nav [data-view=room]').click();
  await until(()=>select('#rmName'),'room lobby');
  select('#rmName').value='Проверка';
  select('[data-rm=create]').click();
  await until(()=>select('#roomBody .rm-head h1')?.textContent==='Проверка','room');
  select('#chatText').value='Проверка чата';
  select('#chatForm .send').click();
  await until(()=>select('#chatList')?.textContent.includes('Проверка чата'),'room events');
  return true;
}

const watchdog=setTimeout(()=>{console.error('Electron smoke test timed out');app.exit(1);},60000);
app.once('browser-window-created',(_event,win)=>{
  win.webContents.once('did-finish-load',async()=>{
    try {
      const server=await require('../server/sonora-server').start({dataDir:join(dir,'server'),port:0});
      const base='http://127.0.0.1:'+server.port;
      let ok;
      try {
        const response=await fetch(base+'/auth/register',{method:'POST',
          body:JSON.stringify({login:'offline',name:'Тест <профиль>',password:'local-test'})});
        if(!response.ok) throw Error('isolated account setup failed');
        const params=JSON.stringify([file,base,folder]);
        ok=await win.webContents.executeJavaScript('('+exercise.toString()+')(...'+params+', '+checkSettings.toString()+')',true);
      } finally {await server.close();}
      if (!ok) throw Error('Incomplete renderer check');
      console.log('Electron smoke test passed');
      app.quit();
    } catch(error) {
      console.error(error);
      app.exit(1);
    }
  });
});
app.once('quit',()=>{
  clearTimeout(watchdog);
  try {fs.rmSync(dir,{recursive:true,force:true});} catch {}
});
require('../main');
