'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const {join} = require('node:path');
const {Readable} = require('node:stream');
const {EventEmitter} = require('node:events');
const native = require('../native');
const start = require('../server/sonora-server').start;
function temp(t) {
  const dir = fs.mkdtempSync(join(require('node:os').tmpdir(),'sonora-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('local IDs, Unicode paths, ID3v1, hidden directories and fallback names', async t => {
  const dir = temp(t), core = native('desktop',dir);
  try {
    const file = join(dir,'01. Тест — 123.mp3');
    fs.writeFileSync(file,Buffer.from('ID3'));
    const tag = Buffer.alloc(128);
    tag.write('TAGabc'); tag.write('Artist',33);
    fs.writeFileSync(join(dir,'b.mp3'),tag);
    fs.mkdirSync(join(dir,'.skip')); fs.writeFileSync(join(dir,'.skip','c.mp3'),tag);
    const tracks = await core.call('addPaths',[dir,file]);
    assert.equal(tracks.length,2);
    const a=tracks[0];
    assert.equal(a.id,'f'+crypto.createHash('sha1').update(file).digest('hex').slice(0,14));
    assert.equal(a.src,'sonora://media/'+Buffer.from(file).toString('base64url')+'.mp3');
    assert.equal(a.artist,'Тест'); assert.equal(a.title,'123');
    assert.equal(tracks[1].title,'abc'); assert.equal(tracks[1].artist,'Artist');
    assert.deepEqual(await core.call('filesExist',[file,dir]),[true,false]);
  } finally {await core.close();}
});
test('recover library, merge numeric and string IDs, settings and themes',async t=>{
  const dir=temp(t), core=native('desktop',dir);
  try {
    const lib={liked:[{id:1}],playlists:[],files:[],local:[]};
    await core.call('saveLibrary',lib);
    await core.call('saveLibrary',{...lib,liked:[]});
    fs.writeFileSync(join(dir,'library.json'),'{');
    assert.deepEqual(await core.call('getLibrary'),lib);
    const file=join(dir,'example.sonora-theme.json');
    fs.writeFileSync(file,JSON.stringify({liked:[{id:'1'},{id:2},{id:2}]}));
    const merged=await core.call('importLibrary',file);
    assert.deepEqual(merged.liked,[{id:1},{id:2}]);
    await assert.rejects(core.call('saveLibrary',{}));
    await core.call('exportLibrary',file);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)),merged);
    await core.call('saveState',{queue:[1],pos:22});
    assert.equal((await core.call('getState')).pos,22);
    await core.call('exportTheme',{path:file,theme:{values:{theme:'warm'}}});
    assert.deepEqual(await core.call('importTheme',file),{name:'example',values:{theme:'warm'}});
    assert.deepEqual(await core.call('waveform',{samples:[0,70,140]}),[0,0.5,1]);
  } finally {await core.close();}
});

// A real Rust server on an ephemeral loopback port, with an existing Node database.
test('HTTP + SSE, legacy scrypt, sessions, friendships, room permissions and queue deltas',async t=>{
  const dataDir=temp(t);
  const old={id:'legacy',login:'old',name:'Old',salt:'010203',friends:[],inReq:[],outReq:[],showcase:[]};
  old.hash=crypto.scryptSync('test-123',old.salt,64).toString('hex');
  fs.writeFileSync(join(dataDir,'db.json'),JSON.stringify({users:{legacy:old},sessions:{}}));
  let srv=await start({dataDir,port:0});
  try {
    const api=async(method,url,token,body,code=200)=>{
      const response=await fetch('http://127.0.0.1:'+srv.port+url,{
        method,headers:token?{Authorization:'Bearer '+token}:{},
        body:body===undefined ? undefined : JSON.stringify(body),signal:AbortSignal.timeout(15000)
      });
      assert.equal(response.status,code,url);
      if (url==='/events') {
        const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
        let pending='';
        return async name=>{
          for (;;) {
            const end=pending.indexOf('\n\n');
            if(end>=0){
              const frame=pending.slice(0,end);
              pending=pending.slice(end+2);
              if(frame.includes('event: '+name+'\n')) return JSON.parse(frame.split('\n').find(l=>l.startsWith('data: ')).slice(6));
              continue;
            }
            const {done,value}=await reader.read();
            if(done){if(!name)return null;throw Error('Missing SSE event '+name);}
            pending+=value;
          }
        };
      }
      const result=await response.json();
      assert.equal(result.ok,code===200);
      return result.data;
    };
    const register=(login)=>api('POST','/auth/register','',{login,password:'test-123'});
    const a=await api('POST','/auth/login','',{login:'old',password:'test-123'});
    await api('POST','/auth/login','',{login:'old',password:'incorrect'},401);
    const b=await register('second'), c=await register('third');
    assert.equal((await api('GET','/ping')).users,3);
    const stream=await api('GET','/events',b.token);
    assert.equal((await stream('hello')).me.id,b.user.id);
    await assert.rejects(start({dataDir:temp(t),port:srv.port}),{code:'EADDRINUSE'});
    await api('PATCH','/me',a.token,{name:'Слушатель',showcase:[{id:123,path:'private'}]});
    const user=await api('GET','/users/legacy',b.token);
    assert.equal(user.name,'Слушатель');assert.deepEqual(user.showcase,[{id:'123'}]);
    assert.equal(user.hash,undefined);
    assert.equal((await api('GET','/users/search?q=old',b.token))[0].id,'legacy');
    await api('POST','/friends/request',a.token,{id:b.user.id});
    assert.equal((await stream('friends')).from.id,a.user.id);
    await api('POST','/friends/accept',b.token,{id:a.user.id});
    assert.equal((await api('GET','/friends',a.token)).friends[0].id,b.user.id);
    const room=await api('POST','/rooms',a.token,{open:false});
    const path='/rooms/'+room.id;
    await api('POST',path+'/invite',a.token,{id:b.user.id});
    await api('POST','/rooms/join',b.token,{id:room.id});
    await api('POST','/rooms/join',c.token,{id:room.id},403);
    await api('POST',path+'/state',b.token,{playing:true},403);
    await api('POST',path+'/state',a.token,{queue:[{id:'1'}]});
    await api('POST',path+'/state',a.token,{playing:true,pos:30});
    assert.equal((await stream('roomState')).state.queue.length,1);
    const delta=await stream('roomState');
    assert.equal(delta.state.rev,2);
    assert.equal(delta.state.queue,undefined);
    const state=(await api('GET','/rooms/current',b.token)).state;
    assert.equal(state.rev,2);assert.equal(state.qrev,1);assert.equal(state.queue.length,1);
    await api('POST',path+'/chat',b.token,{text:'hello'});
    await api('POST',path+'/leave',a.token,{});
    assert.equal((await api('GET','/rooms/current',b.token)).host,b.user.id);
    await api('POST','/me/password',a.token,{old:'test-123',password:'test-456'});
    await api('POST','/auth/logout',b.token,{});
    assert.equal(await stream(null),null);
    const updated=JSON.parse(fs.readFileSync(join(dataDir,'db.json'))).users.legacy;
    assert.equal(crypto.scryptSync('test-456',updated.salt,64).toString('hex'),updated.hash);
    await srv.close();
    srv=await start({dataDir,port:0});
    await api('GET','/me',b.token,undefined,401);
    assert.equal((await api('GET','/me',a.token)).name,'Слушатель');
    await api('POST','/auth/login','',{login:'old',password:'test-456'});
  } finally {await srv.close();}
});

test('provider pagination, ordered tracks, preview matching and stream fallback',async t=>{
  const dir=temp(t);
  const calls=[];
  const media={transcodings:[
    {format:{protocol:'hls',mime_type:'audio/ogg'},url:'ogg'},
    {format:{protocol:'hls',mime_type:'audio/mp4'},url:'aac'},
    {format:{protocol:'progressive',mime_type:'audio/mpeg'},url:'mp3'}
  ]};
  const track={id:11,kind:'track',user:{username:'Тест'},title:'Пример',media,artwork_url:'test-large.jpg'};
  const core=native('desktop',dir,undefined,async (op,args)=>{
    if(op==='track')return track;
    const [url,p]=args;
    calls.push(url);
    switch(url){
      case '/resolve':return p.url.endsWith('/sets/test') ? {kind:'playlist',tracks:[{id:2},track]} : {id:3,kind:'user',username:'abc'};
      case '/tracks':return [{...track,id:2}];
      case '/users/3/track_likes':return {collection:[{track},{track}],next_href:'https://api-v2.soundcloud.com/page2'};
      case 'https://api-v2.soundcloud.com/page2':return {collection:[{track:{...track,id:2}}]};
      case '/search/tracks':return {collection:[{...track,id:1,policy:'SNIP'},track]};
      case 'mp3':throw Error('offline');
      case 'aac':return {url:'example'};
      case 'audio.getPlaylistById':return {title:'Плейлист'};
      case 'audio.get':return {count:2,items:[{id:p.offset,owner_id:-9,access_key:'k',duration:30}]};
      default:throw Error(url);
    }
  });
  const api=(name,arg)=>core.call('provider',{name,arg});
  try {
    assert.deepEqual(await core.call('parseList','#EXTM3U\n#EXTINF:42,Тест — Пример\nТест — Пример\n/a.mp3'),['Тест — Пример']);
    const [match,playlist,likes,vk,stream]=await Promise.all([
      api('search',{q:'тест — пример',best:true}),api('resolve','https://soundcloud.com/test/sets/test'),
      api('likes',{url:'@abc'}),api('vkResolve','https://vk.com/music/playlist/-9_2_key'),api('stream',11)
    ]);
    assert.equal(match.id,11);assert.equal(match.artwork,'test-t500x500.jpg');
    assert.deepEqual(playlist.tracks.map(t=>t.id),[2,11]);
    assert.deepEqual(likes.tracks.map(t=>t.id),[11,2]);
    assert.equal(vk.tracks[1].vkId,'-9_1_k');assert.equal(vk.tracks[0].duration,30000);
    assert.deepEqual(stream,{index:1,total:2,hls:true,mime:'audio/mp4',url:'example'});
    assert.ok(!calls.includes('ogg'));
    await assert.rejects(api('resolve','https://soundcloud.com.invalid/track'));
  } finally {await core.close();}
});

test('renderer submits ordered queue operations and keeps object identity',async t=>{
  const dir=temp(t),core=native('desktop',dir);
  const src=fs.readFileSync(join(__dirname,'../renderer/app.js'),'utf8');
  const controller=src.slice(src.indexOf('let queuePending ='),src.indexOf('function renderQueue()'));
  const S={queue:[],orig:[],idx:-1,shuffle:false,repeat:'off',set:{}};
  const loads=[],errors=[];
  const noop=()=>{};
  const ctx={S,crypto:crypto.webcrypto,$:()=>({}),api:core.call,audio:{currentTime:0},syncModes:noop,
    renderSource:noop,renderQueue:noop,saveState:noop,load:()=>loads.push(S.idx),toast:(m,e)=>{if(e)errors.push(m);}};
  try {
    const action=Function(...Object.keys(ctx),controller+';return queueAction;')(...Object.values(ctx));
    const a={id:1},b={id:2},c={id:3};
    await action('play',{tracks:[a,b,a,c],pos:0});
    await action('shuffle');
    await action('shuffle');
    assert.deepEqual(S.queue,[a,b,a,c]);
    await Promise.all([action('next'),action('next'),action('prev')]);
    assert.deepEqual(loads,[0,1,2,1]);
    await action('remove',{pos:0});
    assert.equal(S.queue[S.idx],b);
    await action('insert',{tracks:[c]});
    assert.equal(S.queue[S.idx+1],c);
    await action('clear');
    assert.deepEqual(S.queue,[b]);assert.deepEqual(errors,[]);
  } finally {await core.close();}
});

test('Electron main entry, native initialization, IPC and orderly exit', {timeout:8000}, async t=>{
  const dir=temp(t);
  const root=join(__dirname,'..');
  fs.writeFileSync(join(dir,'settings.json'),JSON.stringify({accHost:false,discordRpc:false,compact:true}));
  const app=new EventEmitter(), noop=()=>{};
  let ready,fail,invoke,finish;
  const started=new Promise((ok,no)=>{ready=ok;fail=no;});
  const stopped=new Promise(ok=>{finish=ok;});
  Object.assign(app,{whenReady:async()=>{},getVersion:()=> '1.0.0',getPath:()=>dir,commandLine:{appendSwitch:noop},
    requestSingleInstanceLock:()=>true,setAppUserModelId:noop,quit:finish});
  const electron={
    app,protocol:{registerSchemesAsPrivileged:noop,handle:noop},
    ipcMain:{on:noop,handle:(event,fn)=>{invoke=fn;}},
    nativeImage:{createFromPath:noop},dialog:{showErrorBox:(_,msg)=>fail(Error(msg))},
    Menu:{buildFromTemplate:noop},globalShortcut:{register:noop,unregisterAll:noop},
    session:{defaultSession:{webRequest:{onHeadersReceived:noop}}},
    Tray:class extends EventEmitter {setToolTip(){}setContextMenu(){}},
    BrowserWindow:class extends EventEmitter {
      constructor(){super();this.webContents=Object.assign(new EventEmitter(),{send:noop,setWindowOpenHandler:noop});}
      setMenu(){}loadFile(){ready();}isDestroyed(){return false;}setThumbarButtons(){}setAlwaysOnTop(){}setIcon(){}
    }
  };
  const loader=require('node:module').createRequire(join(root,'main.js'));
  const electronRequire=name=>name==='electron'?electron:loader(name);
  const env=Object.assign(new EventEmitter(),{argv:[],platform:process.platform});
  Function('require','process','__dirname',fs.readFileSync(join(root,'main.js'),'utf8'))(electronRequire,env,root);
  await started;
  const call=async(op,arg)=>{
    const r=await invoke({},op,arg);assert.ok(r.ok,r.error);return r.data;
  };
  try {
    assert.equal((await call('getSettings')).density,'compact');
    assert.deepEqual((await call('getLibrary')).files,[]);
    const cfg=await call('setSettings',{theme:'light'});
    const html=await call('settingsHtml',{settings:cfg,filter:'тема'});
    assert.match(html,/value="light" selected/);
    const src=join(dir,'постер.png');
    fs.writeFileSync(src,'example');
    const changed=await call('setBackgroundFrom',src);
    assert.ok(fs.existsSync(changed.bgImage));assert.equal(changed.bgMode,'image');
    await call('clearBackground');
    assert.ok(fs.existsSync(src));assert.ok(!fs.existsSync(changed.bgImage));
    assert.deepEqual(await call('parseList','A - B\nA - B'),['A - B']);
  } finally {
    app.emit('before-quit');
    app.emit('will-quit',{preventDefault:noop});
    await stopped;
  }
  assert.equal(JSON.parse(fs.readFileSync(join(dir,'settings.json'))).theme,'light');
});

test('streamed exports preserve media bytes, ID3, artwork and concurrent names',async t=>{
  const folder=temp(t);
  const track={artist:'Группа',title:'Тест / файл',album:'Пример',genre:'Тест'};
  const options={kind:'audio',track};
  const media=Buffer.alloc(600000,50);
  const cover=Buffer.alloc(512,0);
  cover.write('GIF');
  const chunks=[Buffer.alloc(0),Buffer.from('ID3\x03\0\0\0\0\0\x02xx'),media.subarray(0,2),media.subarray(2)];
  let total=0;
  const results=await Promise.all([
    native.exportFile(folder,options,chunks,cover,n=>{total+=n;}),
    native.exportFile(folder,options,chunks,cover)
  ]);
  assert.equal(total,media.length+12);
  assert.notEqual(results[0].path,results[1].path);
  assert.deepEqual(fs.readdirSync(folder).sort(),['Группа - Тест файл (2).mp3','Группа - Тест файл.mp3']);
  for(const r of results) {
    const bytes=fs.readFileSync(r.path);
    assert.equal(r.ext,'mp3');
    assert.equal(r.size,bytes.length);
    assert.deepEqual(bytes.subarray(-media.length),media);
    assert.equal(bytes.lastIndexOf('ID3'),0);
  }
  const core=native('desktop',folder);
  try {
    const [file]=await core.call('addPaths',[results[0].path]);
    for (const key of Object.keys(track)) assert.equal(file[key],track[key]);
    assert.match(file.artwork,/\.gif\?v=/);
  } finally {await core.close();}
  const copy=await native.exportFile(folder,{kind:'copy',track,ext:'.flac'},Readable.toWeb(Readable.from([media])));
  assert.deepEqual(fs.readFileSync(copy.path),media);
  const art=await native.exportFile(folder,{kind:'cover',track},[cover]);
  assert.equal(art.ext,'gif');
  assert.deepEqual(fs.readFileSync(art.path),cover);
});
test('interrupted export never publishes a partial file',async t=>{
  const folder=temp(t), options={kind:'copy',ext:'wav',track:{title:'Test'}};
  async function* broken() {yield Buffer.alloc(300000); throw Error('interrupted');}
  await assert.rejects(native.exportFile(folder,options,broken()),/interrupted/);
  await assert.rejects(native.exportFile(folder,{...options,ext:'../../test'},[Buffer.alloc(512)]));
  assert.deepEqual(fs.readdirSync(folder),[]);
});

test('rendered playlists, queue, library and latest view win during concurrent updates',async t=>{
  const dir=temp(t),core=native('desktop',dir);
  const src=fs.readFileSync(join(__dirname,'../renderer/app.js'),'utf8');
  const html=fs.readFileSync(join(__dirname,'../renderer/index.html'),'utf8');
  const icons=Object.fromEntries(Array.from(html.matchAll(/<svg data-icon="(\w+)" ([^\n]*?<\/svg>)/g),m=>[m[1],'<svg '+m[2]]));
  assert.ok(icons.play && icons.heart);
  const code=src.slice(src.indexOf('function viewMarkup('),src.indexOf('function trackView('));
  const commits=[],errors=[];
  const ui=Function('api','toast','ICON',code+';return {view,replaceView}')(core.call,msg=>errors.push(msg),icons);
  const tracks=[{title:'<b>A</b>',id:1,artist:'x',source:'local',duration:60100},
    {title:'B',artist:'y',id:2,source:'vk',duration:1000,downloadable:true}];
  const box={};
  try {
    const payload={tracks,liked:[2],key:'lib',meta:{id:'local',kind:'local',title:'<Test>'}};
    await ui.view(box,{view:'playlist',...payload});
    assert.match(box.innerHTML,/&lt;Test&gt;/);
    assert.match(box.innerHTML,/&lt;b&gt;A&lt;\/b&gt;/);
    assert.match(box.innerHTML,/data-pl="rename"/);
    assert.match(box.innerHTML,/Скачать доступные \(1\)/);
    assert.match(box.innerHTML,/1:01/);
    assert.doesNotMatch(box.innerHTML,/<!--i:|\{\}/);
    const show=(view,idx=1)=>ui.view(box,{view,...payload,idx},()=>commits.push(view));
    await Promise.all([show('playlist'),show('list'),show('queue')]);
    assert.deepEqual(commits,['queue']);
    assert.match(box.innerHTML,/qrow played/);
    assert.match(box.innerHTML,/qrow playing/);
    assert.match(box.innerHTML,/icon on/);
    const stale=show('list');
    ui.replaceView(box,'empty');
    assert.equal(await stale,false);
    assert.equal(box.innerHTML,'empty');
    await ui.view(box,{view:'library',cards:[{title:'Избранное',liked:true,count:23,id:'liked'}]});
    assert.match(box.innerHTML,/23 трека/);
    assert.deepEqual(errors,[]);
  } finally {await core.close();}
});

test('catalog matching, v2 cache, fallback and network failure',async t=>{
  const dir=temp(t), H={};
  const track={title:'Démo',artist:'Example',duration:60000};
  let mode='cached', calls=0;
  const net={fetch:async url=>{
    calls++;
    if (mode==='offline') throw Error('offline');
    if (mode==='missing') return {ok:false,status:404};
    if (url.includes('lrclib')) return {ok:true,json:async()=>mode==='timed' ? [
      {trackName:'Demo',artistName:'Example',duration:61,syncedLyrics:'[00:00.120]A'}
    ] : []};
    if(url.includes('api/search'))return {ok:true,json:async()=>({
      response:{sections:[{type:'song',hits:[{result:{artist_names:'Example',title:'Demo',url:'https://genius.com/example'}}]}]}
    })};
    return {ok:true,text:async()=>'<div data-lyrics-container="true">B<div data-exclude-from-selection>C</div></div>'};
  }};
  const catalog=require('../extras')({H,net,native:(...args)=>core.call(...args),SCError:Error});
  const core=native('desktop',dir,undefined,catalog);
  try {
    const folder=join(dir,'lyrics');
    fs.mkdirSync(folder,{recursive:true});
    const key=crypto.createHash('sha1').update('v2|Example|Démo|60').digest('hex');
    fs.writeFileSync(join(folder,key+'.json'),JSON.stringify({plain:'X'}));
    assert.equal((await H.lyrics({track})).plain,'X');
    assert.equal(calls,0);
    fs.unlinkSync(join(folder,key+'.json'));
    mode='timed';
    const [a,b]=await Promise.all([H.lyrics({track}),H.lyrics({track})]);
    assert.deepEqual(a,b);
    assert.equal(a.synced[0].t,120);
    assert.deepEqual(JSON.parse(fs.readFileSync(join(folder,key+'.json'))),a);
    mode='plain';
    assert.equal((await H.lyrics({track,q:'example'})).plain,'B');
    mode='missing';
    assert.equal(await H.lyrics({track,q:'other'}),null);
    mode='offline';
    await assert.rejects(H.lyrics({track,q:'unknown'}),/не отвечают/);
    assert.ok(fs.readdirSync(folder).every(p=>p.endsWith('.json')));
  } finally {await core.close();}
});

test('room sync preserves duplicate positions and drops delayed events after leaving',async t=>{
  const dir=temp(t),core=native('desktop',dir);
  const js=fs.readFileSync(join(__dirname,'../renderer/social.js'),'utf8');
  const code=js.slice(js.indexOf('  let syncTicket'),js.indexOf('  // отправить своё состояние'));
  const first={id:1}, duplicate={id:1}, second={id:2}, local={id:'f',source:'local'};
  const S={queue:[local,first,duplicate,second],cur:second,idx:3};
  const R={lastRev:0},room={name:'A'}, A={room};
  const syncable=t=>t && t.source!=='local',calls=[];
  const ctx={A,R,S,syncable,api:core.call,serverNow:()=>12000,sig:q=>q.filter(syncable).map(t=>t.id).join('|'),
    audio:{currentSrc:'a',currentTime:0,paused:true},load:(...a)=>calls.push(['load',S.idx,...a]),
    renderSource(){}, renderQueue(){},seekTo:x=>calls.push(['seek',x]),play:()=>calls.push(['play']),
    toast:message=>assert.fail(message)};
  try{
    const apply=Function(...Object.keys(ctx),code+';return applyState')(...Object.values(ctx));
    const st={track:{id:'1',duration:9000},queue:[first,duplicate,second],idx:1,playing:true,at:11000,pos:5000,rev:1};
    room.state=st;
    await apply(st);
    assert.equal(S.queue[S.idx],duplicate);
    assert.deepEqual(calls,[['load',2,6000,true]]);
    S.cur=duplicate;
    room.state={...st,rev:2,pos:2000};
    await apply(room.state);
    assert.deepEqual(calls.slice(1),[['seek',3],['play']]);
    await apply(st);
    room.state={...st,rev:3,track:second};
    const late=apply(room.state);
    A.room=null;
    await late;
    assert.equal(R.lastRev,2);
    assert.equal(calls.length,3);
  } finally {await core.close();}
});

test('standalone binary serves HTTP without a parent pipe and limits request bodies',async t=>{
  const dir=temp(t);
  const srv=require('node:child_process').spawn(native.binary,['serve'],{
    stdio:['ignore','pipe','inherit'],env:{...process.env,PORT:'0',HOST:'127.0.0.1',DATA:dir}
  });
  const closed=new Promise(resolve=>srv.once('close',resolve));
  try{
    const reader=require('node:readline').createInterface({input:srv.stdout});
    const {value}=await reader[Symbol.asyncIterator]().next();
    const base='http://127.0.0.1:'+JSON.parse(value).port;
    const ping=await fetch(base+'/ping');
    assert.equal((await ping.json()).data.name,'sonora-server');
    assert.equal(ping.headers.get('cache-control'),'no-store');
    const preflight=await fetch(base+'/auth/register',{method:'OPTIONS'});
    assert.equal(preflight.status,204);
    assert.match(preflight.headers.get('access-control-allow-headers'),/Authorization/);
    const post=body=>fetch(base+'/auth/register',{method:'POST',body});
    assert.equal((await post('[]')).status,400);
    assert.equal((await post('{')).status,400);
    assert.equal((await post(' '.repeat(4194305))).status,413);
    assert.equal((await fetch(base+'/me')).status,401);
    assert.equal((await fetch(base+'/ping')).status,200);
  } finally {srv.kill();await closed;}
});

test('two desktop cores follow room events, restore the session and isolate server changes',{timeout:30000},async t=>{
  const server=await start({dataDir:temp(t),port:0});
  const base='http://127.0.0.1:'+server.port, dir=temp(t), other=temp(t);
  const events=[];
  const open=()=>native('desktop',dir,(name,data)=>{if(name==='social')events.push(data);});
  let a=open();
  const b=native('desktop',other);
  const waitFor=async check=>{
    for(let i=0;i<200;i++){
      const found=events.find(check);
      if(found)return found.data;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.fail('Missing event. Received '+events.map(e=>e.ev).join(', '));
  };
  const connect=async (core,login)=>{
    assert.equal((await core.call('accPing',base)).name,'sonora-server');
    assert.equal((await core.call('accSetServer',base)).loggedIn,false);
    await core.call('saveSettings',{accServer:base});
    return core.call('accAuth',{mode:'register',login,password:'test-123'});
  };
  const api=(core,m,p,b)=>core.call('net',{m,p,b});
  try {
    const [alice,bob]=await Promise.all([connect(a,'alice'),connect(b,'bob')]);
    assert.equal((await waitFor(e=>e.ev==='hello')).me.id,alice.id);
    assert.equal((await a.call('accInfo')).conn,'on');
    await api(b,'POST','/friends/request',{id:alice.id});
    assert.equal((await waitFor(e=>e.ev==='friends')).from.id,bob.id);
    await api(a,'POST','/friends/accept',{id:bob.id});
    const room=await api(a,'POST','/rooms',{name:'Комната',open:true});
    await api(b,'POST','/rooms/join',{code:room.code});
    await api(b,'POST','/rooms/'+room.id+'/state',{track:{title:'Тест',id:10},playing:true,pos:311});
    const event=await waitFor(e=>e.ev==='roomState');
    assert.equal(event.state.track.title,'Тест');
    assert.equal(event.roomId,room.id);
    await a.close();
    a=open();
    events.length=0;
    const init=await a.call('init',join(dir,'no-migration'));
    assert.equal(init.account,undefined);
    assert.equal((await a.call('accStart')).loggedIn,true);
    assert.equal((await waitFor(e=>e.ev==='hello')).me.id,alice.id);
    assert.equal((await api(a,'GET','/me')).id,alice.id);
    await assert.rejects(api(a,'GET','//example.invalid/'),/Неверный запрос/);
    await a.call('accSetServer','localhost:8788');
    assert.equal((await a.call('accInfo')).loggedIn,false);
    assert.equal(JSON.parse(fs.readFileSync(join(dir,'account.json'))).token,'');
    await b.call('accLogout');
    assert.equal((await b.call('accInfo')).conn,'off');
  } finally {await Promise.all([a.close(),b.close()]);await server.close();}
});
