'use strict';

// Runs in the actual page. Assert both the UI response and the value returned
// by the main process. Never call the renderer's settings handlers directly.
module.exports = async function checkSettings(select, until, folder) {
  function check(ok, step) {
    if (!ok) throw Error('Settings: '+step);
  }
  function click(selector) {
    const target=select(selector);
    check(target && !target.disabled && getComputedStyle(target).pointerEvents!=='none',selector);
    target.click();
  }
  async function stored(key,expected) {
    const r=await window.sd.call('getSettings');
    check(r.ok && r.data[key]===expected,key+' expected '+expected);
  }
  async function choose(key,value) {
    const q='[data-set="'+key+'"][data-val="'+value+'"]';
    click(q);
    await until(()=>select(q+'.on'),key+' '+value);
    await stored(key,value);
  }
  async function toggle(key) {
    const q='[data-set="'+key+'"]';
    const on=!select(q).classList.contains('on');
    click(q);
    await until(()=>select(q)?.classList.contains('on')===on,'toggle '+key);
    await stored(key,on);
  }
  async function edit(key,value) {
    const field=select('[data-set="'+key+'"]');
    check(field && getComputedStyle(field).pointerEvents!=='none',key);
    field.value=value;
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.dispatchEvent(new Event('change',{bubbles:true}));
    await stored(key,value);
  }
  async function dropdown(key,value) {
    const q='[data-set="'+key+'"]';
    const index=[...select(q).options].findIndex(x=>x.value===value);
    click(q+' + .dd');
    // Simulate a delayed scroll event from bringing the field into view.
    select('#main').dispatchEvent(new Event('scroll'));
    check(!select('.dd-menu').classList.contains('hidden'),key+' dropdown stays open');
    click('.dd-menu [data-i="'+index+'"]');
    await stored(key,value);
  }
  for(const field of document.querySelectorAll('#setFilter,#bar button,#settingsBody [data-set]')) {
    check(field.getBoundingClientRect().right<=innerWidth+1,'clipped '+(field.dataset.set||field.id||field.className));
  }
  await toggle('panelGlass');
  await edit('panelOpacity',50);
  await toggle('panelGlass');
  check(!select('[data-set=panelOpacity]'),'conditional controls');
  for(const mode of ['classic','compact','sonora']){
    await choose('ui',mode);
    check(document.body.dataset.ui===mode,'layout '+mode);
  }
  for(const [key,value] of Object.entries({
    density:'comfy',corners:'round',coverStyle:'vinyl',npLayout:'center',
    progressStyle:'wave',barStyle:'docked',quality:'aac',seekStep:15,volumeStep:10,
    appIcon:'clear',bgMode:'gradient',visualizer:'bars'
  })) await choose(key,value);
  await edit('titleScale',1.2);
  check(select('#npTitle').style.fontSize==='65px','title size');
  await edit('coverSize',320);
  await edit('visOpacity',40);
  await edit('bgDim',45);
  await edit('fadeMs',800);
  for(const key of ['coverAccent','gradAccent','gradAnim','animations','glow','sidebarCollapsed',
    'showStats','trimMemory','fade','skipPreviews','resume','autoPlayOnStart','mono','eqOn',
    'notifications','miniOnTop','openAfterDownload','thumbar','eco','alwaysOnTop','closeToTray',
    'startWithSystem','startMinimized','globalHotkeys','discordRpc','discordCover','discordButtons',
    'discordShowPaused','discordRpc']) {
    await toggle(key);
  }
  await edit('speed',1.25);
  check(select('#audio').playbackRate===1.25,'playback speed');
  await edit('zoom',1.05);
  await edit('zoom',1);
  await edit('gradAngle',90);
  click('[data-gradop=add]');
  await until(()=>select('[data-grad="3"]'),'gradient stop');
  click('[data-gradop=del]');
  await until(()=>!select('[data-grad="3"]'),'remove gradient stop');
  await dropdown('startView','files');
  await dropdown('font','custom');
  await until(()=>select('[data-set=fontCustom]'),'custom font');
  await edit('fontCustom','sans-serif');
  await dropdown('theme','custom');
  await until(()=>select('[data-set=cBg]'),'custom theme');
  await edit('cBg','#223344');
  check(document.body.style.getPropertyValue('--bg')==='#223344','custom color');
  const swatch=select('[data-type=color]:not(.on)');
  const accent=swatch.dataset.val;
  swatch.click();
  await until(()=>select('[data-type=color].on')?.dataset.val===accent,'accent');
  await stored('accent',accent);
  await choose('bgMode','solid');
  await edit('solidColor','#123456');
  await until(()=>select('[data-reset=solidColor]'),'reset color button');
  click('[data-reset=solidColor]');
  await until(()=>!select('[data-reset=solidColor]'),'reset color');
  await stored('solidColor','');
  await choose('bgMode','image');
  await until(()=>select('[data-bg=clear]'),'background image');
  await choose('bgFit','contain');
  await edit('bgBlur',18);
  click('[data-bg=clear]');
  await until(()=>select('[data-set=bgMode][data-val=cover].on'),'clear background');
  await edit('fileTemplate','{title}');
  click('[data-folder=pick]');
  await until(()=>select('[data-folder=pick]').previousElementSibling.textContent===folder,'choose folder');
  await stored('downloadDir',folder);
  await toggle('eqOn');
  click('[data-btn=equalizer]');
  click('[data-preset=bass]');
  click('#eqClose');
  await stored('eqPreset','bass');
  check(select('[data-set=eqOn].on'),'sync equalizer switch');
  click('[data-btn=css]');
  const css=select('#cssIn');
  css.value='body { --test-color: red }';
  css.dispatchEvent(new Event('input',{bubbles:true}));
  click('#cssOk');
  await stored('customCss',css.value);
  click('[data-theme-op=save]');
  select('#askIn').value='Пример';
  click('#askOk');
  await until(()=>select('[data-tcard="user:0"]'),'save theme');
  click('[data-texp="0"]');
  await until(()=>select('#toast').textContent==='Стиль сохранён в файл','export theme');
  click('[data-tdel="0"]');
  click('#cOk');
  await until(()=>!select('[data-tcard="user:0"]'),'delete theme');
  click('[data-theme-op=import]');
  await until(()=>select('[data-tcard="user:0"]') && select('#toast').textContent.includes('добавлен'),'import theme');
  click('[data-btn=export]');
  await until(()=>select('#toast').textContent==='Библиотека сохранена','export library');
  click('[data-btn=import]');
  await until(()=>select('#toast').textContent==='Библиотека импортирована','import library');
  localStorage.recent='["test"]';
  click('[data-btn=recent]');
  check(!localStorage.recent,'clear recent searches');
  click('[data-btn=cache]');
  await until(()=>select('#toast').textContent==='Кэш очищен','clear cache');
  click('[data-btn=reset]');
  click('#cNo');
  await stored('theme','custom');
  const filter=select('#setFilter');
  filter.value='эквалайзер';
  filter.dispatchEvent(new Event('input'));
  await until(()=>select('[data-btn=equalizer]') && !select('[data-set=panelGlass]'),'filter settings');
  filter.value='';
  filter.dispatchEvent(new Event('input'));
  await until(()=>select('[data-set=panelGlass]'),'clear filter');
};
