'use strict';
/* Sonora — интерфейс */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const audio = $('#audio');
const S = {
  set: {}, lib: {playlists: [], liked: [], local: [], files: []}, queue: [], orig: [], idx: -1, shuffle: false, repeat: 'off',
  source: null, lists: {}, meta: {}, type: 'tracks', q: '', offset: 0, view: 'now', dl: [], wave: [],
  hls: null, vol: .8, muted: false, sleep: null, coverColor: null, pendingPos: 0, cur: null, discord: {status: 'off', user: ''},
};

const ICON = {
  play: '<svg viewBox="0 0 24 24" class="fill"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" class="fill"><path d="M6.5 4h4v16h-4zM13.5 4h4v16h-4z"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/></svg>',
  queue: '<svg viewBox="0 0 24 24"><path d="M4 6h12M4 12h12M4 18h8m8-4v8m-4-4h8"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h6m6-4 5 3-5 3z"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M12 4v10m0 0 4-4m-4 4-4-4M5 20h14"/></svg>',
  ext: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6m0-6-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg>',
  moon: '<svg viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  speed: '<svg viewBox="0 0 24 24"><path d="M12 14l4-4M3.3 17a9 9 0 1 1 17.4 0"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  note: '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm11-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16m0 4v-4h-4"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  eq: '<svg viewBox="0 0 24 24"><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/></svg>',
  palette: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.5 0-.4-.2-.8-.4-1-.3-.3-.4-.7-.4-1.1 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.4-4-7.9-9-7.9z"/><circle cx="7.5" cy="11.5" r="1"/><circle cx="10.5" cy="7.5" r="1"/><circle cx="15.5" cy="8.5" r="1"/></svg>',
  win: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></svg>',
  key: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>',
  data: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 16v-5M12 8h.01"/></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/></svg>',
  vk: '<svg viewBox="0 0 24 24" class="fill"><path d="M12.8 17.5C6.9 17.5 3.4 13.4 3.3 6.6h3c.1 5 2.4 7.1 4.1 7.6V6.6h2.9v4.3c1.7-.2 3.4-2.1 4-4.3h2.8c-.5 2.6-2.4 4.5-3.8 5.3 1.4.6 3.6 2.3 4.4 5.6h-3.1c-.7-2.1-2.4-3.8-4.3-4v4z"/></svg>',
  brush: '<svg viewBox="0 0 24 24"><path d="M9.5 14.5 20 4l-1-1-10.5 10.5M9.5 14.5c-.5 2.5-2 5.5-6.5 5.5 0-3 1-6 4.5-7.5z"/></svg>',
  code: '<svg viewBox="0 0 24 24"><path d="m8 7-5 5 5 5M16 7l5 5-5 5"/></svg>',
  wave: '<svg viewBox="0 0 24 24"><path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4"/></svg>',
  discord: '<svg viewBox="0 0 24 24"><path d="M8.5 7.5c2.3-.7 4.7-.7 7 0M8 16.5c2.6.9 5.4.9 8 0M7.6 6.8 6 7.6C4.6 10 4 12.6 4.2 15.4c1.2 1.1 2.5 1.8 4 2.3l1-1.6M16.4 6.8l1.6.8c1.4 2.4 2 5 1.8 7.8-1.2 1.1-2.5 1.8-4 2.3l-1-1.6"/><circle cx="9.5" cy="12.5" r="1.2"/><circle cx="14.5" cy="12.5" r="1.2"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19.5 10 4 4 0 0 1 18 18z"/></svg>',
};

/* ---------- утилиты ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fmt = ms => { const s = Math.max(0, Math.floor((ms || 0) / 1000)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
const num = n => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1).replace('.0', '') + 'K' : String(n || 0);
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return n + ' ' + (m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c); };
const isSC = s => /^https?:\/\/(www\.|m\.|on\.)?soundcloud\.(com|app)/i.test(String(s).trim());
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
let toastT;
function toast(msg, err) {
  const t = $('#toast'); t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toastT); toastT = setTimeout(() => t.className = err ? 'err' : '', 2600);
}
async function api(ch, arg) {
  const r = await window.sd.call(ch, arg);
  if (!r || !r.ok) throw new Error((r && r.error) || 'Ошибка');
  return r.data;
}
const empty = (text, icon = ICON.note) => `<div class="empty">${icon}<div>${esc(text)}</div></div>`;
const skeleton = n => Array.from({length: n}, () => '<div class="skeleton"></div>').join('');
// битые картинки — просто прячем (inline-обработчики запрещены CSP)
document.addEventListener('error', e => { if (e.target.tagName === 'IMG' && e.target.getAttribute('src')) e.target.removeAttribute('src'); }, true);

/* ---------- окно ---------- */
document.addEventListener('click', e => { const b = e.target.closest('[data-win]'); if (b) window.sd.win(b.dataset.win); });
$('.tb-drag').addEventListener('dblclick', () => window.sd.win('max'));
window.sd.on('win-state', s => { $('#tbMax').innerHTML = s.maximized
  ? '<svg viewBox="0 0 24 24"><rect x="5" y="8" width="11" height="11" rx="1.5"/><path d="M8 8V6a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-2"/></svg>'
  : '<svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="1.5"/></svg>'; });
window.sd.on('mini', on => { document.body.classList.toggle('mini-mode', on); syncProgress(); });

/* ---------- навигация ---------- */
function show(view) {
  S.view = view;
  document.body.classList.toggle('view-now', view === 'now');
  $$('nav button').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  $$('.view').forEach(v => v.classList.toggle('on', v.id === 'view-' + view));
  if (view === 'library') renderLibrary();
  if (view === 'downloads') renderDownloads();
  if (view === 'settings') renderSettings();
  if (view === 'files') renderFiles();
  if (view === 'import' && importTabNow === 'vk') renderVk();
  if (view === 'now') { renderQueue(); requestAnimationFrame(drawWave); }
  if (window.Social) Social.onShow(view);
  $$('.side-list button').forEach(b => b.classList.remove('on'));
  $('#main').scrollTop = 0;
}
$$('nav button').forEach(b => b.onclick = () => show(b.dataset.view));
document.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) show(g.dataset.go); });
$('#barNow').onclick = e => { if (!e.target.closest('button')) show('now'); };
$('#sideCollapse').onclick = () => setSetting('sidebarCollapsed', !S.set.sidebarCollapsed);

/* ---------- строки треков ---------- */
const liked = id => S.lib.liked.some(t => t.id === id);
const curId = () => S.queue[S.idx]?.id;
const srcTag = t => t.source === 'local' ? '<span class="tag src">ФАЙЛ</span>' : t.source === 'vk' ? '<span class="tag src vk">VK</span>' : '';
function statsOf(t) {
  if (t.source === 'local') return esc([t.album, t.year].filter(Boolean).join(' · ') || (t.path || '').split(/[\\/]/).slice(-2, -1)[0] || '');
  if (t.source === 'vk') return esc(t.album || 'ВКонтакте');
  return `▶ ${num(t.plays)} · ♥ ${num(t.likes)}`;
}
function row(t, i, key) {
  const dl = t.downloadable;
  return `<div class="track${curId() === t.id ? ' playing' : ''}" data-key="${key}" data-i="${i}" data-id="${esc(t.id)}"${i < 24 ? ` style="animation-delay:${i * 18}ms"` : ' style="animation:none"'}>
    <div class="n"><span>${i + 1}</span><button data-act="play" title="Играть">${ICON.play}</button></div>
    <img class="cover" loading="lazy" src="${esc(t.artwork)}" alt="">
    <div class="info"><b>${esc(t.title)}${srcTag(t)}${t.snippet ? '<span class="tag">ПРЕВЬЮ</span>' : ''}${dl ? '<span class="tag free">FREE DL</span>' : ''}</b>
      <span>${t.artistUrl ? `<a href="${esc(t.artistUrl)}" target="_blank">${esc(t.artist)}</a>` : esc(t.artist)}${t.genre ? ' · ' + esc(t.genre) : ''}</span></div>
    <div class="stats">${statsOf(t)}</div>
    <div style="display:flex;align-items:center;gap:8px">
      <div class="acts">
        <button class="icon${liked(t.id) ? ' on' : ''}" data-act="like" title="В избранное">${ICON.heart}</button>
        <button class="icon" data-act="queue" title="В очередь">${ICON.queue}</button>
        ${t.source === 'local' ? `<button class="icon" data-act="reveal" title="Показать в папке">${ICON.folder}</button>` : `<button class="icon" data-act="dl" title="Скачать">${ICON.down}</button>`}
        <button class="icon" data-act="menu" title="Ещё"><svg viewBox="0 0 24 24" class="fill"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></button>
      </div>
      ${curId() === t.id ? '<span class="dur"><span class="eqbars"><i></i><i></i><i></i></span></span>' : `<span class="dur">${fmt(t.duration)}</span>`}
    </div></div>`;
}
function list(key, tracks, meta) {
  S.lists[key] = tracks; if (meta) S.meta[key] = meta;
  return `<div class="list" data-list="${key}">${tracks.map((t, i) => row(t, i, key)).join('')}</div>`;
}
function markPlaying() {
  const id = curId();
  $$('.track[data-id]').forEach(r => {
    const on = r.dataset.id === String(id) && r.dataset.key !== 'queue';
    if (r.dataset.key === 'queue') return;
    if (r.classList.contains('playing') === on) return;
    r.classList.toggle('playing', on);
    const d = r.querySelector('.dur');
    const t = (S.lists[r.dataset.key] || [])[+r.dataset.i];
    if (d && t) d.innerHTML = on ? '<span class="eqbars"><i></i><i></i><i></i></span>' : fmt(t.duration);
  });
}
document.addEventListener('click', e => {
  const r = e.target.closest('.track[data-key]'); if (!r || e.target.closest('a')) return;
  const key = r.dataset.key, i = +r.dataset.i, tracks = S.lists[key], t = tracks?.[i]; if (!t) return;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'like') { toggleLike(t); e.target.closest('button').classList.toggle('on', liked(t.id)); }
  else if (act === 'queue') addToQueue([t]);
  else if (act === 'dl') { const b = e.target.closest('button').getBoundingClientRect(); download(t, b.right, b.bottom + 4); }
  else if (act === 'reveal') api('showFile', t.path);
  else if (act === 'menu') { const b = e.target.closest('button').getBoundingClientRect(); trackMenu(t, key, i, b.right, b.bottom + 4); }
  else if (act === 'rmq') removeFromQueue(i);
  else if (key === 'queue') { if (i === S.idx) togglePlay(); else { S.idx = i; load(); } }
  else playList(tracks, i, S.meta[key]);
});
document.addEventListener('contextmenu', e => {
  const r = e.target.closest('.track[data-key]'); if (!r) return;
  e.preventDefault();
  const t = S.lists[r.dataset.key]?.[+r.dataset.i]; if (t) trackMenu(t, r.dataset.key, +r.dataset.i, e.clientX, e.clientY);
});

/* ---------- всплывающие меню и окна ---------- */
const pop = $('#pop');
function popMenu(items, x, y) {
  pop.innerHTML = items.map((it, i) => it === '-' ? '<div class="sep"></div>' : it.head ? `<div class="ph">${esc(it.head)}</div>`
    : `<button class="pi${it.on ? ' on' : ''}" data-i="${i}" ${it.disabled ? 'disabled style="opacity:.4"' : ''}>${it.icon || ''}<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</button>`).join('');
  pop.classList.remove('hidden');
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = clamp(x - w, 8, innerWidth - w - 8) + 'px';
  pop.style.top = (y + h > innerHeight - 8 ? Math.max(8, y - h - 8) : y) + 'px';
  pop.onclick = e => { const b = e.target.closest('.pi'); if (!b || b.disabled) return; const it = items[+b.dataset.i]; if (!it.keep) hidePop(); it.fn && it.fn(); };
}
function hidePop() { pop.classList.add('hidden'); }

/* ---------- красивые выпадающие списки вместо системных (системный рисовался белым) ---------- */
const ddMenu = document.createElement('div'); ddMenu.className = 'dd-menu hidden'; document.body.appendChild(ddMenu);
let ddSel = null;
function ddLabel(sel) { const o = sel.options[sel.selectedIndex]; return o ? o.textContent : ''; }
function enhanceSelects(root = document) {
  root.querySelectorAll('select.field:not(.dd-src)').forEach(sel => {
    sel.classList.add('dd-src');
    const b = document.createElement('button'); b.type = 'button'; b.className = 'field dd';
    b.innerHTML = `<span></span><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>`;
    b.firstChild.textContent = ddLabel(sel);
    if (sel.id) b.dataset.for = sel.id;
    sel.after(b); sel._dd = b;
    b.onclick = e => { e.stopPropagation(); ddSel === sel ? closeDd() : openDd(sel); };
    b.onkeydown = e => {
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return; e.preventDefault(); e.stopPropagation();
      const i = clamp(sel.selectedIndex + (e.key === 'ArrowDown' ? 1 : -1), 0, sel.options.length - 1);
      if (i !== sel.selectedIndex) ddPick(sel, i);
    };
  });
}
function ddPick(sel, i) {
  sel.selectedIndex = i; if (sel._dd) sel._dd.firstChild.textContent = ddLabel(sel);
  sel.dispatchEvent(new Event('change', {bubbles: true}));
}
function openDd(sel) {
  ddSel = sel; sel._dd.classList.add('open');
  ddMenu.innerHTML = [...sel.options].map((o, i) => `<button type="button" class="${i === sel.selectedIndex ? 'on' : ''}" data-i="${i}"><span>${esc(o.textContent)}</span><svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg></button>`).join('');
  ddMenu.classList.remove('hidden');
  const r = sel._dd.getBoundingClientRect(), h = ddMenu.offsetHeight;
  ddMenu.style.minWidth = r.width + 'px';
  ddMenu.style.left = clamp(r.left, 8, innerWidth - ddMenu.offsetWidth - 8) + 'px';
  ddMenu.style.top = (r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px';
  ddMenu.querySelector('.on')?.scrollIntoView({block: 'nearest'});
}
function closeDd() { if (ddSel?._dd) ddSel._dd.classList.remove('open'); ddSel = null; ddMenu.classList.add('hidden'); }
ddMenu.onclick = e => { const b = e.target.closest('[data-i]'); if (!b || !ddSel) return; const sel = ddSel; closeDd(); ddPick(sel, +b.dataset.i); };
document.addEventListener('mousedown', e => { if (ddSel && !ddMenu.contains(e.target) && !e.target.closest('.dd')) closeDd(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && ddSel) closeDd(); }, true);
addEventListener('resize', closeDd); document.addEventListener('scroll', e => { if (ddSel && !ddMenu.contains(e.target)) closeDd(); }, true);
document.addEventListener('mousedown', e => { if (!pop.contains(e.target) && !e.target.closest('#moreBtn,#npAdd,[data-act=menu]')) hidePop(); });

function modal(html, onMount) {
  $('#modalBox').innerHTML = html; $('#modal').classList.remove('hidden');
  if (onMount) onMount($('#modalBox'));
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modalBox').innerHTML = ''; }
$('#modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') closeModal(); });
function ask(title, value = '', okText = 'Сохранить') {
  return new Promise(res => {
    modal(`<h3>${esc(title)}</h3><input class="field" id="askIn" style="width:100%" value="${esc(value)}">
      <div class="row"><button class="ghost" id="askNo">Отмена</button><button class="btn" id="askOk">${esc(okText)}</button></div>`, box => {
      const inp = box.querySelector('#askIn'); inp.focus(); inp.select();
      const done = v => { closeModal(); res(v); };
      box.querySelector('#askOk').onclick = () => done(inp.value.trim() || null);
      box.querySelector('#askNo').onclick = () => done(null);
      inp.onkeydown = e => { if (e.key === 'Enter') done(inp.value.trim() || null); if (e.key === 'Escape') done(null); };
    });
  });
}
function confirmBox(title, text, okText = 'Удалить') {
  return new Promise(res => {
    modal(`<h3>${esc(title)}</h3><p class="muted">${esc(text)}</p><div class="row"><button class="ghost" id="cNo">Отмена</button><button class="btn" id="cOk">${esc(okText)}</button></div>`, box => {
      box.querySelector('#cOk').onclick = () => { closeModal(); res(true); };
      box.querySelector('#cNo').onclick = () => { closeModal(); res(false); };
    });
  });
}

function trackMenu(t, key, i, x, y) {
  const local = S.meta[key]?.kind === 'local';
  popMenu([
    {label: 'Играть', icon: ICON.play, fn: () => key === 'queue' ? (S.idx = i, load()) : playList(S.lists[key], i, S.meta[key])},
    {label: 'Играть следующим', icon: ICON.next, fn: () => playNext(t)},
    {label: 'Добавить в очередь', icon: ICON.queue, fn: () => addToQueue([t])},
    {label: 'Добавить в плейлист…', icon: ICON.list, fn: () => addToPlaylistMenu([t], x, y)},
    {label: liked(t.id) ? 'Убрать из избранного' : 'В избранное', icon: ICON.heart, fn: () => { toggleLike(t); refreshLists(); }},
    '-',
    ...(t.source === 'local' ? [
      {label: 'Показать в папке', icon: ICON.folder, fn: () => api('showFile', t.path)},
      {label: 'Изменить название и исполнителя…', icon: ICON.edit, fn: () => editTrack(t)},
      {label: 'Сменить обложку…', icon: ICON.palette, fn: () => changeCover(t)},
      {label: 'Найти на SoundCloud', icon: ICON.cloud, fn: () => { $('#q').value = `${t.artist} ${t.title}`; show('search'); search($('#q').value); }},
      {label: 'Скачать…', icon: ICON.down, hint: 'копия, обложка', keep: true, fn: () => download(t, x, y)},
      ...(key !== 'files' ? [] : ['-', {label: 'Убрать из «Мои файлы»', icon: ICON.trash, fn: () => removeFiles([t.id])}]),
    ] : t.source === 'vk' ? [
      {label: 'Открыть во ВКонтакте', icon: ICON.ext, fn: () => api('openExternal', t.url)},
      {label: 'Найти на SoundCloud', icon: ICON.cloud, fn: () => { $('#q').value = `${t.artist} ${t.title}`; show('search'); search($('#q').value); }},
      {label: 'Скачать…', icon: ICON.down, hint: 'MP3, обложка', keep: true, fn: () => download(t, x, y)},
      {label: 'Копировать «Исполнитель — Название»', icon: ICON.link, fn: () => api('copy', `${t.artist} — ${t.title}`).then(() => toast('Скопировано'))},
    ] : [
      {label: 'Скачать…', icon: ICON.down, hint: 'MP3, обложка', keep: true, fn: () => download(t, x, y)},
      {label: 'Открыть на SoundCloud', icon: ICON.ext, fn: () => api('openExternal', t.url)},
      {label: 'Профиль артиста', icon: ICON.user, disabled: !t.artistUrl, fn: () => openUrl(t.artistUrl)},
      {label: 'Копировать ссылку', icon: ICON.link, fn: () => api('copy', t.url).then(() => toast('Ссылка скопирована'))},
    ]),
    ...(key === 'queue' ? ['-', {label: 'Убрать из очереди', icon: ICON.x, fn: () => removeFromQueue(i)}] : []),
    ...(local ? ['-', {label: 'Удалить из плейлиста', icon: ICON.trash, fn: () => removeFromLocal(S.meta[key].id, i)}] : []),
  ], x, y);
}

/* ---------- настройки ---------- */
const FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const EQ_PRESETS = {
  flat: ['Ровно', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]], bass: ['Бас', [6, 5, 4, 2, 0, 0, 0, 0, 0, 0]],
  bassboost: ['Бас-буст', [9, 7, 5, 2, 0, -1, 0, 0, 0, 0]], vocal: ['Вокал', [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1]],
  rock: ['Рок', [5, 3, -1, -2, -1, 1, 3, 4, 4, 4]], pop: ['Поп', [-1, 1, 3, 4, 3, 0, -1, -1, 0, 1]],
  electronic: ['Электроника', [5, 4, 1, 0, -2, 1, 0, 1, 4, 5]], hiphop: ['Хип-хоп', [5, 4, 1, 3, -1, -1, 1, -1, 2, 3]],
  jazz: ['Джаз', [3, 2, 1, 2, -1, -1, 0, 1, 2, 3]], classical: ['Классика', [4, 3, 2, 1, -1, -1, 0, 2, 3, 4]],
  treble: ['Высокие', [0, 0, 0, 0, 0, 1, 3, 5, 6, 7]], night: ['Тихо ночью', [4, 3, 1, 0, -1, 0, 1, 2, 3, 3]],
};
const ACCENTS = ['#d9694f', '#ff4e80', '#e5484d', '#ff5c8a', '#f76b15', '#f5a524', '#30a46c', '#12a594', '#3e9bff', '#6e56cf', '#d6409f', '#ededed'];
const SCHEMA = [
  ['Внешний вид', 'palette', [
    {k: 'theme', t: 'select', l: 'Тема', o: [['warm', 'Тёплая'], ['dark', 'Графит'], ['amoled', 'AMOLED (чёрная)'], ['midnight', 'Полночь'], ['forest', 'Лес'], ['mocha', 'Мокко'], ['light', 'Светлая'], ['custom', '✦ Своя — любые цвета']]},
    {t: 'ccolors', l: 'Цвета своей темы', d: 'Фон, панели, текст и второстепенный текст. Остальные оттенки подбираются сами', vis: s => s.theme === 'custom'},
    {k: 'accent', t: 'colors', l: 'Акцентный цвет', d: 'Кнопки, активный трек, индикаторы'},
    {k: 'coverAccent', t: 'toggle', l: 'Цвет из обложки', d: 'Акцент подстраивается под обложку текущего трека'},
    {k: 'gradAccent', t: 'toggle', l: 'Градиентные кнопки', d: 'Кнопка «Играть» и заполнение полос — переливом из цветов градиента (настраиваются в разделе «Фон»)'},
    {k: 'font', t: 'select', l: 'Шрифт', o: [['segoe', 'Segoe UI'], ['bahn', 'Bahnschrift'], ['trebuchet', 'Trebuchet'], ['georgia', 'Georgia (с засечками)'], ['mono', 'Моноширинный'], ['custom', 'Свой шрифт…']]},
    {k: 'fontCustom', t: 'text', l: 'Название шрифта', d: 'Любой установленный в Windows шрифт, например «Montserrat», «Comic Sans MS», «Consolas»', ph: 'Montserrat', vis: s => s.font === 'custom'},
    {k: 'titleScale', t: 'range', l: 'Размер названия трека', min: .6, max: 1.5, step: .05, f: v => Math.round(v * 100) + '%'},
    {k: 'coverSize', t: 'range', l: 'Размер обложки', d: 'На экране «Сейчас играет»', min: 240, max: 640, step: 10, f: v => v + ' px'},
    {k: 'corners', t: 'seg', l: 'Углы', o: [['sharp', 'Острые'], ['normal', 'Обычные'], ['round', 'Круглые']]},
    {k: 'panelGlass', t: 'toggle', l: 'Стеклянные панели', d: 'Полупрозрачные карточки и меню с размытием — фон просвечивает сквозь интерфейс'},
    {k: 'panelOpacity', t: 'range', l: 'Плотность панелей', min: 15, max: 100, step: 5, f: v => v + '%', vis: s => s.panelGlass},
    {k: 'zoom', t: 'range', l: 'Масштаб интерфейса', min: .8, max: 1.3, step: .05, f: v => Math.round(v * 100) + '%'},
    {k: 'animations', t: 'toggle', l: 'Анимации интерфейса'},
  ]],
  ['Интерфейс', 'win', [
    {k: 'appIcon', t: 'seg', l: 'Иконка окна', d: 'На панели задач и в заголовке. Значок установщика — чёрный', o: [['black', 'Чёрная'], ['clear', 'Без фона']]},
    {k: 'ui', t: 'uicards', l: 'Вид интерфейса', d: 'Раскладка и подача всего окна. Тема, акцент и фон настраиваются отдельно'},
    {k: 'density', t: 'seg', l: 'Плотность', d: 'Размер строк, обложек и отступов в списках', o: [['compact', 'Компактно'], ['normal', 'Обычно'], ['comfy', 'Просторно']]},
    {k: 'npLayout', t: 'seg', l: 'Экран «Сейчас играет»', o: [['split', 'Обложка слева'], ['center', 'По центру'], ['focus', 'Фокус (без очереди)']]},
    {k: 'coverStyle', t: 'seg', l: 'Форма обложки', o: [['square', 'Квадрат'], ['rounded', 'Скруглённая'], ['circle', 'Круг'], ['vinyl', 'Пластинка']], d: '«Пластинка» вращается, пока играет музыка'},
    {k: 'glow', t: 'toggle', l: 'Свечение вокруг обложки'},
    {k: 'progressStyle', t: 'seg', l: 'Полоса прогресса', o: [['line', 'Линия'], ['accent', 'Цветная'], ['wave', 'Волна']]},
    {k: 'barStyle', t: 'seg', l: 'Нижняя панель', o: [['floating', 'Плавающая'], ['docked', 'Во всю ширину']]},
    {k: 'sidebarCollapsed', t: 'toggle', l: 'Свёрнутое боковое меню', d: 'Только значки — больше места для списков'},
    {k: 'showStats', t: 'toggle', l: 'Прослушивания и лайки в списках'},
    {k: 'startView', t: 'select', l: 'Вкладка при запуске', o: [['now', 'Сейчас играет'], ['search', 'Поиск'], ['files', 'Мои файлы'], ['library', 'Библиотека']]},
  ]],
  ['Фон', 'palette', [
    {k: 'bgMode', t: 'seg', l: 'Фон окна', o: [['cover', 'Обложка'], ['image', 'Картинка'], ['video', 'Видео'], ['gradient', 'Градиент'], ['aurora', 'Переливы'], ['solid', 'Цвет']]},
    {t: 'bgpick', l: 'Своё изображение', d: 'JPG, PNG, WEBP или GIF (анимированные тоже). Можно просто перетащить картинку в окно', vis: s => s.bgMode === 'image' || s.bgMode === 'cover'},
    {k: 'bgFit', t: 'seg', l: 'Как разместить картинку', o: [['cover', 'Заполнить'], ['contain', 'Целиком'], ['tile', 'Плиткой']], vis: s => s.bgMode === 'image'},
    {t: 'videopick', l: 'Видеофон', d: 'MP4 или WEBM, проигрывается без звука по кругу. Можно перетащить видео в окно', vis: s => s.bgMode === 'video'},
    {t: 'gradpick', l: 'Цвета градиента', d: 'От 2 до 5 цветов. Используются для фона и градиентных кнопок', vis: s => s.bgMode === 'gradient' || s.gradAccent},
    {k: 'gradAngle', t: 'range', l: 'Угол градиента', min: 0, max: 360, step: 5, f: v => v + '°', vis: s => s.bgMode === 'gradient' || s.gradAccent},
    {k: 'gradAnim', t: 'toggle', l: 'Живой градиент', d: 'Цвета медленно перетекают', vis: s => s.bgMode === 'gradient'},
    {k: 'solidColor', t: 'kcolor', l: 'Цвет фона', vis: s => s.bgMode === 'solid'},
    {k: 'bgBlur', t: 'range', l: 'Размытие фона', min: 0, max: 60, step: 2, f: v => v + ' px', vis: s => ['image', 'video', 'cover'].includes(s.bgMode)},
    {k: 'bgDim', t: 'range', l: 'Затемнение фона', min: 0, max: 90, step: 5, f: v => v + '%', vis: s => ['image', 'video', 'cover', 'gradient'].includes(s.bgMode)},
    {k: 'visualizer', t: 'seg', l: 'Визуализатор музыки', d: 'Полосы спектра на фоне, двигаются в такт', o: [['off', 'Выкл'], ['bars', 'Полосы'], ['mirror', 'Зеркало'], ['ring', 'Круг']]},
    {k: 'visOpacity', t: 'range', l: 'Яркость визуализатора', min: 10, max: 100, step: 5, f: v => v + '%', vis: s => s.visualizer !== 'off'},
  ]],
  ['Стили', 'brush', [
    {t: 'presets', l: 'Готовые стили', d: 'Один клик — и меняются тема, цвета, фон и форма'},
    {t: 'mythemes', l: 'Мои стили', d: 'Сохрани текущее оформление, чтобы вернуться к нему или поделиться файлом'},
    {t: 'button', l: 'Свой CSS', d: 'Для тех, кто хочет поменять вообще всё. Применяется сразу', b: 'Редактировать', fn: () => openCss()},
  ]],
  ['Discord', 'discord', [
    {t: 'dstatus', l: 'Статус в Discord', d: 'Друзья видят, что ты слушаешь: трек, артиста, обложку и сколько осталось'},
    {k: 'discordRpc', t: 'toggle', l: 'Показывать, что я слушаю'},
    {k: 'discordClientId', t: 'text', l: 'Свой ID приложения Discord (необязательно)', d: 'ID уже встроен в Sonora — статус работает сразу. Поле нужно, только если хочешь своё приложение', ph: '1587912410231214226', dep: 'discordRpc'},
    {t: 'button', l: 'Портал разработчиков Discord', d: 'Там же в Rich Presence → Art Assets загрузи assets/icon.png под именем logo — это картинка, когда у трека нет обложки', b: 'Открыть', fn: () => window.open('https://discord.com/developers/applications')},
    {k: 'discordCover', t: 'toggle', l: 'Обложка трека в статусе', dep: 'discordRpc'},
    {k: 'discordButtons', t: 'toggle', l: 'Кнопка «Слушать на SoundCloud»', d: 'Видна другим в твоём профиле', dep: 'discordRpc'},
    {k: 'discordShowPaused', t: 'toggle', l: 'Показывать статус на паузе', d: 'Иначе статус пропадает, пока музыка на паузе', dep: 'discordRpc'},
  ]],
  ['Производительность', 'speed', [
    {k: 'trimMemory', t: 'toggle', l: 'Освобождать память в фоне', d: 'Когда окно свёрнуто или спрятано в трей — очищать кэш картинок и остановить визуальные эффекты. Музыка не прерывается'},
    {k: 'eco', t: 'toggle', l: 'Экономичный режим', d: 'Без размытий, анимаций и фона из обложки — меньше нагрузка на процессор и видеокарту, дольше работа от батареи'},
  ]],
  ['Воспроизведение', 'play', [
    {k: 'quality', t: 'seg', l: 'Формат потока', d: 'Если формат не подошёл, плеер сам попробует следующий', o: [['auto', 'Авто'], ['mp3', 'MP3'], ['aac', 'AAC']]},
    {k: 'speed', t: 'range', l: 'Скорость воспроизведения', min: .5, max: 2, step: .05, f: v => (+v).toFixed(2).replace(/\.?0+$/, '') + '×'},
    {k: 'seekStep', t: 'seg', l: 'Шаг перемотки стрелками', o: [[5, '5 с'], [10, '10 с'], [15, '15 с'], [30, '30 с']]},
    {k: 'fade', t: 'toggle', l: 'Плавная пауза и старт', d: 'Звук мягко затухает при паузе и нарастает при запуске'},
    {k: 'fadeMs', t: 'range', l: 'Длительность затухания', min: 100, max: 1500, step: 50, f: v => v + ' мс', dep: 'fade'},
    {k: 'skipPreviews', t: 'toggle', l: 'Пропускать 30-секундные превью', d: 'Треки, которые SoundCloud отдаёт только отрывком'},
    {k: 'resume', t: 'toggle', l: 'Восстанавливать очередь', d: 'После перезапуска продолжить с того же трека и места'},
    {k: 'autoPlayOnStart', t: 'toggle', l: 'Сразу играть при запуске', dep: 'resume'},
    {k: 'volumeStep', t: 'seg', l: 'Шаг громкости (колесо, ↑ ↓)', o: [[2, '2%'], [5, '5%'], [10, '10%']]},
  ]],
  ['Звук', 'eq', [
    {k: 'eqOn', t: 'toggle', l: 'Эквалайзер', d: '10 полос, пресеты и предусиление'},
    {t: 'button', l: 'Настройка эквалайзера', b: 'Открыть', fn: () => openEQ()},
    {k: 'mono', t: 'toggle', l: 'Моно-звук', d: 'Сводит стерео в один канал — удобно с одним наушником'},
  ]],
  ['Окно и система', 'win', [
    {k: 'closeToTray', t: 'toggle', l: 'Сворачивать в трей при закрытии', d: 'Музыка продолжит играть, значок останется рядом с часами'},
    {k: 'startWithSystem', t: 'toggle', l: 'Запускать вместе с Windows'},
    {k: 'startMinimized', t: 'toggle', l: 'При автозапуске — сразу в трей', dep: 'startWithSystem'},
    {k: 'alwaysOnTop', t: 'toggle', l: 'Окно поверх всех окон'},
    {k: 'miniOnTop', t: 'toggle', l: 'Мини-плеер поверх всех окон'},
    {k: 'notifications', t: 'toggle', l: 'Уведомление о смене трека', d: 'Показывается, когда окно свёрнуто или не в фокусе'},
    {k: 'globalHotkeys', t: 'toggle', l: 'Глобальные горячие клавиши', d: 'Ctrl+Alt+Пробел / ← / → / ↑ / ↓ / L работают из любой программы'},
    {k: 'thumbar', t: 'toggle', l: 'Кнопки в превью на панели задач', d: 'Назад / пауза / вперёд при наведении на значок'},
  ]],
  ['Загрузки', 'down', [
    {t: 'folder', l: 'Папка для загрузок'},
    {k: 'fileTemplate', t: 'text', l: 'Шаблон имени файла', d: 'Доступно: {artist}, {title}, {genre}, {id}'},
    {k: 'openAfterDownload', t: 'toggle', l: 'Показывать файл в папке после загрузки'},
  ]],
  ['ВКонтакте', 'vk', [{t: 'vk', l: 'Аккаунт ВКонтакте'}]],
  ['SoundCloud', 'cloud', [
    {k: 'client_id', t: 'text', l: 'client_id', d: 'Определяется сам. Очистите поле, если поиск перестал работать', ph: 'автоматически'},
  ]],
  ['Горячие клавиши', 'key', [{t: 'keys'}]],
  ['Данные', 'data', [
    {t: 'buttons', l: 'Библиотека', d: 'Перенос плейлистов и избранного, в том числе из старой версии (data/library.json)',
      bs: [['Экспорт', () => api('exportLibrary').then(ok => ok && toast('Библиотека сохранена'))],
        ['Импорт', () => api('importLibrary').then(lib => { if (lib) { S.lib = lib; renderSide(); toast('Библиотека импортирована'); } }).catch(e => toast(e.message, true))]]},
    {t: 'buttons', l: 'История поиска', bs: [['Очистить', () => { localStorage.removeItem('recent'); renderRecent(); toast('История очищена'); }]]},
    {t: 'buttons', l: 'Кэш', d: 'Обложки и временные данные', bs: [['Очистить кэш', () => api('clearCache').then(() => toast('Кэш очищен'))]]},
    {t: 'buttons', l: 'Сброс', d: 'Вернуть все настройки по умолчанию (библиотека сохранится)', bs: [['Сбросить', async () => {
      if (!await confirmBox('Сбросить настройки?', 'Все настройки вернутся к значениям по умолчанию.', 'Сбросить')) return;
      S.set = await api('resetSettings'); applySettings(); renderSettings(); toast('Настройки сброшены');
    }, 'danger']]},
  ]],
  ['Аккаунт и друзья', 'user', [{t: 'account', l: 'Аккаунт сервер друзья комната'}]],
  ['О программе', 'info', [{t: 'about'}]],
];
const DSTAT = {
  on: ['ok', 'Подключено'], off: ['', 'Выключено'], reconnect: ['wait', 'Переподключаюсь…'],
  nodiscord: ['wait', 'Discord не запущен — подключусь, когда откроешь'], badid: ['bad', 'Discord отклонил ID приложения — проверь его'],
};
const UI_KINDS = [
  ['sonora', 'Sonora', 'Современный: фон из обложки, плавающая панель, мягкие эффекты'],
  ['classic', 'Классический', 'Минималистичный: спокойный тёплый фон, обложка слева, название по центру и аккуратные карточки'],
  ['compact', 'Компактный', 'Узкое меню, мелкая обложка и плотные списки — для маленьких окон'],
];
const KEYS = [['Пробел', 'Пауза / играть'], ['← / →', 'Перемотка'], ['Shift + ← / →', 'Предыдущий / следующий трек'], ['N / P', 'Следующий / предыдущий'],
  ['↑ / ↓', 'Громкость'], ['M', 'Без звука'], ['L', 'В избранное'], ['S', 'Перемешать'], ['R', 'Режим повтора'],
  ['Ctrl + F или /', 'Поиск'], ['Ctrl + 1…7', 'Вкладки'], ['Ctrl + M', 'Мини-плеер'], ['Esc', 'Закрыть меню']];

function setSetting(k, v, quiet) {
  S.set[k] = v; applySettings();
  api('setSettings', {[k]: v}).catch(e => toast(e.message, true));
  if (!quiet && S.view === 'settings') renderSettings(true);
}
function hexRgb(h) { h = h.replace('#', ''); if (h.length === 3) h = h.replace(/./g, c => c + c); const n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function setAccent(hex) {
  const r = document.documentElement.style;
  r.setProperty('--accent', hex); r.setProperty('--accent-rgb', hexRgb(hex).join(','));
}
function applyBackdrop() {
  const bd = $('#bdImg'), s = S.set;
  const own = s.bgMode === 'image' && s.bgImageUrl;
  const url = own ? s.bgImageUrl : (s.bgMode === 'cover' && !s.eco ? (S.cur?.artwork || s.bgImageUrl || '') : '');
  const css = url ? `url("${url.replace(/"/g, '%22')}")` : 'none';
  if (bd.style.backgroundImage !== css) bd.style.backgroundImage = css;
  bd.classList.toggle('has', !!url); bd.classList.toggle('custom', !!own);
}
function applySettings() {
  const s = S.set, b = document.body;
  b.dataset.theme = s.theme; b.dataset.bg = s.bgMode; b.dataset.ui = s.ui || 'sonora';
  b.classList.toggle('no-anim', !s.animations);
  const compact = s.ui === 'compact';
  b.dataset.density = compact ? 'compact' : s.density || 'normal'; b.dataset.np = s.npLayout || 'split'; b.dataset.cover = s.coverStyle || 'rounded';
  b.dataset.barstyle = s.barStyle || 'floating'; b.dataset.font = s.font || 'segoe'; b.dataset.corners = s.corners || 'normal';
  b.classList.toggle('glow', !!s.glow); b.classList.toggle('eco', !!s.eco);
  b.style.setProperty('--bgblur', (+s.bgBlur || 0) + 'px'); b.style.setProperty('--bgdim', String((+s.bgDim || 0) / 100));
  if (s.bgMode === 'image' && !s.bgImageUrl) b.dataset.bg = 'cover';
  if (s.bgMode === 'video' && !s.bgVideoUrl) b.dataset.bg = 'cover';
  applyBackdrop();
  b.classList.toggle('hide-stats', !s.showStats); b.classList.toggle('side-collapsed', !!s.sidebarCollapsed || compact);
  b.classList.toggle('accent-bar', s.progressStyle === 'accent');
  setAccent(s.coverAccent && S.coverColor ? S.coverColor : s.accent);
  window.sd.zoom(s.zoom);
  audio.defaultPlaybackRate = audio.playbackRate = +s.speed || 1;
  audio.preservesPitch = true;
  const wave = s.progressStyle === 'wave';
  $('#wave').classList.toggle('hidden', !wave); $('#pbar').classList.toggle('hidden', wave);
  if (wave && S.cur && !S.wave.length) fetchWave(S.cur, loadSeq);
  applyCustom();
  applyEQ(); renderChips();
}

// живые мини-макеты режимов интерфейса для настроек: показывают, как будет выглядеть окно
function uiPreview(kind) {
  const art = S.cur && S.cur.artwork ? `<img src="${esc(S.cur.artwork)}" alt="">` : '';
  const title = esc(S.cur ? S.cur.title : 'Название трека'), artist = esc(S.cur ? S.cur.artist : 'Исполнитель');
  const rows = n => Array.from({length: n}, (_, i) => `<i class="r${i === 0 ? ' on' : ''}"><u></u><s></s><em></em></i>`).join('');
  const rail = n => `<span class="m-rail">${Array.from({length: n}, (_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}</span>`;
  if (kind === 'classic') return `<span class="uiprev classic"><span class="m-tb"><i></i><i></i><i></i></span>${rail(6)}
    <span class="m-body"><span class="m-top"><span class="m-cover">${art}</span>
      <span class="m-right"><span class="m-pill"><i></i>${artist}</span><b class="m-title">${title}</b><span class="m-sub">@${artist}</span>
        <span class="m-prog"><i></i></span><span class="m-card m-ctl"><i></i><i></i><i class="pl"></i><i></i><i></i></span><span class="m-card m-vol"><i></i></span></span></span>
      <span class="m-card m-queue"><span class="m-qh"><b>Очередь</b><em></em><em></em></span>${rows(3)}</span></span></span>`;
  if (kind === 'compact') return `<span class="uiprev compact"><span class="m-tb"><i></i><i></i><i></i></span>${rail(7)}
    <span class="m-body"><span class="m-top"><span class="m-cover">${art}</span><span class="m-right"><b class="m-title">${title}</b><span class="m-sub">${artist}</span><span class="m-prog"><i></i></span></span></span>
      <span class="m-list">${rows(6)}</span></span><span class="m-bar"><i></i><i class="pl"></i><i></i></span></span>`;
  return `<span class="uiprev sonora"><span class="m-bg">${art}</span><span class="m-tb"><i></i><i></i><i></i></span>
    <span class="m-side"><b></b>${Array.from({length: 5}, (_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}<b></b><i></i><i></i></span>
    <span class="m-body"><span class="m-top"><span class="m-cover">${art}</span><span class="m-right"><span class="m-pill"><i></i>SoundCloud</span><b class="m-title">${title}</b><span class="m-sub">${artist}</span>
      <span class="m-prog"><i></i></span><span class="m-ctl"><i></i><i></i><i class="pl"></i><i></i><i></i></span></span></span>
      <span class="m-list">${rows(3)}</span></span></span>`;
}

let settingsOpen = new Set();
function renderSettings(keepScroll) {
  const s = S.set, f = ($('#setFilter').value || '').toLowerCase();
  const ctl = it => {
    const v = s[it.k];
    if (it.t === 'toggle') return `<button class="toggle${v ? ' on' : ''}" data-set="${it.k}" data-type="toggle"></button>`;
    if (it.t === 'seg') return `<div class="seg">${it.o.map(([val, lab]) => `<button class="${String(v) === String(val) ? 'on' : ''}" data-set="${it.k}" data-type="seg" data-val="${val}">${esc(lab)}</button>`).join('')}</div>`;
    if (it.t === 'select') return `<select class="field" data-set="${it.k}" data-type="select">${it.o.map(([val, lab]) => `<option value="${val}" ${String(v) === String(val) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
    if (it.t === 'range') return `<input type="range" class="range accent" data-set="${it.k}" data-type="range" min="${it.min}" max="${it.max}" step="${it.step}" value="${v}" style="--v:${(v - it.min) / (it.max - it.min) * 100}%"><span class="val">${it.f(+v)}</span>`;
    if (it.t === 'colors') return `<div class="swatches">${ACCENTS.map(c => `<button style="background:${c}" class="${c === v ? 'on' : ''}" data-set="accent" data-type="color" data-val="${c}"></button>`).join('')}<input type="color" value="${v}" data-set="accent" data-type="picker" title="Свой цвет"></div>`;
    if (it.t === 'text') return `<input class="field" data-set="${it.k}" data-type="text" value="${esc(v)}" placeholder="${esc(it.ph || '')}">`;
    if (it.t === 'button') return `<button class="ghost" data-btn="${it._id}">${esc(it.b)}</button>`;
    if (it.t === 'buttons') return it.bs.map((b, j) => `<button class="ghost ${b[2] || ''}" data-btn="${it._id}" data-j="${j}">${esc(b[0])}</button>`).join('');
    if (it.t === 'bgpick') return `${s.bgImageUrl ? `<span class="bgthumb" style="background-image:url('${esc(s.bgImageUrl)}')"></span>` : ''}<button class="ghost" data-bg="pick">${s.bgImageUrl ? 'Заменить' : 'Выбрать…'}</button>${s.bgImageUrl ? '<button class="ghost" data-bg="clear">Убрать</button>' : ''}`;
    if (it.t === 'kcolor') return `<input type="color" value="${esc(v || curColor(it.k))}" data-set="${it.k}" data-type="kpicker">${v ? `<button class="ghost sm" data-reset="${it.k}">Сбросить</button>` : ''}`;
    if (it.t === 'ccolors') return `<div class="ccolors">${CCOLORS.map(([k, lab]) => `<label><input type="color" value="${esc(s[k] || curColor(k))}" data-set="${k}" data-type="kpicker"><span>${lab}</span></label>`).join('')}</div>`;
    if (it.t === 'gradpick') { const g = gradList(); return `<div class="gradpick"><span class="gprev" style="background:linear-gradient(90deg,${g.join(',')})"></span>${g.map((c, j) => `<input type="color" value="${esc(c)}" data-grad="${j}" title="Цвет ${j + 1}">`).join('')}${g.length < 5 ? '<button class="ghost sm" data-gradop="add" title="Добавить цвет">+</button>' : ''}${g.length > 2 ? '<button class="ghost sm" data-gradop="del" title="Убрать цвет">−</button>' : ''}<button class="ghost sm" data-gradop="rnd" title="Случайные цвета">🎲</button></div>`; }
    if (it.t === 'videopick') return `${s.bgVideoUrl ? '<span class="muted small">видео выбрано</span>' : ''}<button class="ghost" data-bg="video">${s.bgVideoUrl ? 'Заменить' : 'Выбрать…'}</button>${s.bgVideoUrl ? '<button class="ghost" data-bg="clearvideo">Убрать</button>' : ''}`;
    if (it.t === 'dstatus') { const d = DSTAT[S.discord.status] || DSTAT.off; return `<span class="dstat ${d[0]}"><i></i>${esc(d[1] + (S.discord.status === 'on' && S.discord.user ? ' · ' + S.discord.user : ''))}</span>`; }
    if (it.t === 'uicards') return `<div class="uicards">${UI_KINDS.map(([val, lab, desc]) => `<button class="uicard${v === val ? ' on' : ''}" data-set="ui" data-type="seg" data-val="${val}">${uiPreview(val)}<b>${esc(lab)}</b><small>${esc(desc)}</small></button>`).join('')}</div>`;
    if (it.t === 'presets') return `<div class="themes">${PRESETS.map((p, j) => themeCard(p, 'preset', j)).join('')}</div>`;
    if (it.t === 'mythemes') return `<div class="themes">${(s.userThemes || []).map((p, j) => themeCard(p, 'user', j)).join('')}</div><div class="row-btns tight"><button class="ghost" data-theme-op="save">Сохранить текущий</button><button class="ghost" data-theme-op="import">Импорт…</button></div>`;
    if (it.t === 'vk') return s.vkUser ? `<span class="vkuser">${s.vkUser.photo ? `<img src="${esc(s.vkUser.photo)}" alt="">` : ''}${esc(s.vkUser.name)}</span><button class="ghost" data-vk="open">Импорт</button><button class="ghost" data-vk="logout">Выйти</button>`
      : `<button class="ghost" data-vk="login">Войти</button><button class="ghost" data-vk="token">Вставить токен</button>`;
    if (it.t === 'folder') return `<span class="mono" title="${esc(s.downloadDirResolved)}">${esc(s.downloadDirResolved)}</span><button class="ghost" data-folder="pick">Изменить</button><button class="ghost" data-folder="open">Открыть</button>`;
    return '';
  };
  let id = 0;
  const html = SCHEMA.map(([title, icon, items]) => {
    const rows = items.map(it => {
      it._id = id++;
      if (it.t === 'keys') return f && !'горячие клавиши'.includes(f) ? '' : `<div class="keys">${KEYS.map(([k, d]) => `<span>${k.split(' ').map(x => /^[+/…или]+$/.test(x) ? x : `<kbd>${esc(x)}</kbd>`).join(' ')}</span><span>${esc(d)}</span>`).join('')}</div>`;
      if (it.t === 'about') return f && !'о программе версия'.includes(f) ? '' : `<div class="set-row"><div class="lbl"><b>Sonora ${esc(s.version)}</b><span>Музыкальный плеер для SoundCloud, ВКонтакте и своих файлов. Плейлисты и настройки хранятся на этом компьютере, а аккаунт, друзья и комнаты — на сервере Sonora.</span></div>
        <div class="ctl"><button class="ghost" data-about="data">Папка данных</button><button class="ghost" data-about="dev">Инструменты разработчика</button></div></div>`;
      if (f && !(it.l + ' ' + (it.d || '') + ' ' + title).toLowerCase().includes(f)) return '';
      if (it.vis && !it.vis(s)) return '';
      const off = it.dep && !s[it.dep];
      if (it.t === 'account') return window.Social ? Social.settingsHtml() : '';
      const wide = ['presets', 'mythemes', 'ccolors', 'uicards'].includes(it.t);
      if (wide) return `<div class="set-row wide"><div class="lbl"><b>${esc(it.l)}</b>${it.d ? `<span>${esc(it.d)}</span>` : ''}</div><div class="ctl">${ctl(it)}</div></div>`;
      return `<div class="set-row" style="${off ? 'opacity:.45;pointer-events:none' : ''}"><div class="lbl"><b>${esc(it.l)}</b>${it.d ? `<span>${esc(it.d)}</span>` : ''}</div><div class="ctl">${ctl(it)}</div></div>`;
    }).join('');
    return rows ? `<div class="set-sec"><h2>${ICON[icon] || ''}${esc(title)}</h2>${rows}</div>` : '';
  }).join('') || empty('Ничего не найдено');
  const sc = $('#main').scrollTop;
  $('#settingsBody').innerHTML = html;
  enhanceSelects($('#settingsBody'));
  if (keepScroll) $('#main').scrollTop = sc;
}
$('#setFilter').oninput = () => renderSettings();
const allItems = () => SCHEMA.flatMap(x => x[2]);
$('#settingsBody').addEventListener('click', async e => {
  const el = e.target.closest('[data-set],[data-btn],[data-folder],[data-about],[data-bg],[data-reset],[data-gradop],[data-theme-op],[data-tcard],[data-tdel],[data-texp],[data-vk]'); if (!el) return;
  if (el.dataset.type === 'kpicker') return;
  if (el.dataset.reset) { setSetting(el.dataset.reset, ''); return; }
  if (el.dataset.gradop) {
    const g = gradList();
    if (el.dataset.gradop === 'add') g.push(randColor());
    if (el.dataset.gradop === 'del') g.pop();
    if (el.dataset.gradop === 'rnd') { const h = Math.random() * 360; g.forEach((_, j) => { g[j] = hsl((h + j * (40 + Math.random() * 50)) % 360, .75, .55); }); }
    setSetting('gradColors', g); return;
  }
  if (el.dataset.themeOp || el.dataset.tcard || el.dataset.tdel || el.dataset.texp) { e.stopPropagation(); return themeAction(el); }
  if (el.dataset.vk) return vkAction(el.dataset.vk);
  if (el.dataset.bg === 'video') { try { const r = await api('pickBackgroundVideo'); if (r) { S.set = r; applySettings(); renderSettings(true); toast('Видеофон установлен'); } } catch (err) { toast(err.message, true); } return; }
  if (el.dataset.bg === 'clearvideo') { S.set = await api('clearBackgroundVideo'); applySettings(); renderSettings(true); return; }
  if (el.dataset.bg === 'pick') { try { const r = await api('pickBackground'); if (r) { S.set = r; applySettings(); renderSettings(true); toast('Фон установлен'); } } catch (err) { toast(err.message, true); } return; }
  if (el.dataset.bg === 'clear') { S.set = await api('clearBackground'); applySettings(); renderSettings(true); return; }
  if (el.dataset.btn !== undefined) { const it = allItems().find(x => x._id === +el.dataset.btn); if (it.fn) it.fn(); else it.bs[+el.dataset.j][1](); return; }
  if (el.dataset.folder === 'pick') { const p = await api('pickFolder'); if (p) { S.set = await api('getSettings'); renderSettings(true); toast('Папка изменена'); } return; }
  if (el.dataset.folder === 'open') return api('openFolder');
  if (el.dataset.about === 'data') return api('openDataFolder');
  if (el.dataset.about === 'dev') return window.sd.win('devtools');
  const k = el.dataset.set, type = el.dataset.type;
  if (type === 'toggle') {
    setSetting(k, !S.set[k]);
    if ((k === 'eqOn' || k === 'mono') && S.set[k]) ensureGraph();
  } else if (type === 'seg') {
    const it = allItems().find(x => x.k === k); const val = it.o ? it.o.find(o => String(o[0]) === el.dataset.val)[0] : el.dataset.val;
    if (k === 'bgMode' && val === 'image' && !S.set.bgImageUrl) {
      try { const r = await api('pickBackground'); if (r) { S.set = r; applySettings(); renderSettings(true); } } catch (err) { toast(err.message, true); }
      return;
    }
    if (k === 'bgMode' && val === 'video' && !S.set.bgVideoUrl) {
      try { const r = await api('pickBackgroundVideo'); if (r) { S.set = r; applySettings(); renderSettings(true); } } catch (err) { toast(err.message, true); }
      return;
    }
    if (k === 'theme' && val === 'custom') seedCustom();
    setSetting(k, val);
    if (k === 'quality' && S.cur) toast('Формат применится со следующего трека');
  } else if (type === 'color') setSetting('accent', el.dataset.val);
});
$('#settingsBody').addEventListener('input', e => {
  const el = e.target; const k = el.dataset.set; if (!k) return;
  if (el.dataset.type === 'range') {
    const it = allItems().find(x => x.k === k), v = +el.value;
    el.style.setProperty('--v', (v - it.min) / (it.max - it.min) * 100 + '%'); el.nextElementSibling.textContent = it.f(v);
    S.set[k] = v; if (k !== 'zoom') applySettings();
  } else if (el.dataset.type === 'picker') { setAccent(el.value); }
  else if (el.dataset.type === 'kpicker') { S.set[k] = el.value; applySettings(); }
});
$('#settingsBody').addEventListener('input', e => {
  const el = e.target; if (el.dataset.grad === undefined) return;
  const g = gradList(); g[+el.dataset.grad] = el.value; S.set.gradColors = g; applySettings();
  const pv = el.parentElement.querySelector('.gprev'); if (pv) pv.style.background = `linear-gradient(90deg,${g.join(',')})`;
});
$('#settingsBody').addEventListener('change', e => { const el = e.target; if (el.dataset.grad !== undefined) setSetting('gradColors', gradList(), true); });
$('#settingsBody').addEventListener('change', e => {
  const el = e.target; const k = el.dataset.set; if (!k) return;
  const type = el.dataset.type;
  if (type === 'range') setSetting(k, +el.value, true);
  else if (type === 'picker') setSetting('accent', el.value);
  else if (type === 'kpicker') setSetting(k, el.value, true);
  else if (type === 'select') { if (k === 'theme' && el.value === 'custom') seedCustom(); setSetting(k, el.value, !['theme', 'font'].includes(k)); }
  else if (type === 'text') { setSetting(k, el.value.trim(), true); toast('Сохранено'); }
});

/* ---------- эквалайзер и звуковой граф ---------- */
let AC = null, G = null;
function ensureGraph() {
  if (AC) return true;
  try {
    AC = new AudioContext();
    const src = AC.createMediaElementSource(audio);
    const pre = AC.createGain();
    const bands = FREQS.map((f, i) => {
      const b = AC.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === FREQS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f; b.Q.value = 1.1; b.gain.value = 0; return b;
    });
    const mono = AC.createGain(); mono.channelCountMode = 'explicit'; mono.channelInterpretation = 'speakers';
    let node = src; [pre, ...bands, mono].forEach(n => { node.connect(n); node = n; });
    mono.connect(AC.destination);
    const an = AC.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = .78; mono.connect(an);
    G = {pre, bands, mono, an};
    applyEQ();
    // текущий поток был открыт без CORS — переоткрываем на том же месте, чтобы звук шёл через эквалайзер

    return true;
  } catch (e) { console.error(e); toast('Эквалайзер недоступен на этом устройстве', true); return false; }
}
function applyEQ() {
  if (!G) return;
  const on = !!S.set.eqOn, eq = S.set.eq || [];
  G.bands.forEach((b, i) => b.gain.setTargetAtTime(on ? (+eq[i] || 0) : 0, AC.currentTime, .03));
  G.pre.gain.setTargetAtTime(on ? Math.pow(10, (+S.set.preamp || 0) / 20) : 1, AC.currentTime, .03);
  G.mono.channelCount = S.set.mono ? 1 : 2;
}
function openEQ() {
  ensureGraph();
  const draw = () => {
    const eq = S.set.eq, lab = f => f >= 1000 ? f / 1000 + 'k' : f;
    modal(`<h3>${ICON.eq} Эквалайзер<span class="sp"></span><button class="toggle${S.set.eqOn ? ' on' : ''}" id="eqToggle"></button></h3>
      <div class="eq">
        <div class="band pre"><span class="db">${S.set.preamp > 0 ? '+' : ''}${S.set.preamp}</span><input type="range" min="-12" max="12" step="1" value="${S.set.preamp}" data-pre><label>Pre</label></div>
        ${FREQS.map((f, i) => `<div class="band"><span class="db">${eq[i] > 0 ? '+' : ''}${eq[i]}</span><input type="range" min="-12" max="12" step="1" value="${eq[i]}" data-band="${i}"><label>${lab(f)}</label></div>`).join('')}
      </div>
      <div class="eq-presets">${Object.entries(EQ_PRESETS).map(([k, [n]]) => `<button data-preset="${k}" class="${S.set.eqPreset === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="row"><button class="btn" id="eqClose">Готово</button></div>`, box => {
      box.querySelector('#eqToggle').onclick = () => { setSetting('eqOn', !S.set.eqOn, true); draw(); };
      box.querySelector('#eqClose').onclick = closeModal;
      box.oninput = e => {
        const el = e.target, v = +el.value;
        if (el.dataset.band !== undefined) { const eq2 = S.set.eq.slice(); eq2[+el.dataset.band] = v; S.set.eq = eq2; S.set.eqPreset = 'custom'; }
        else if (el.dataset.pre !== undefined) S.set.preamp = v;
        el.previousElementSibling.textContent = (v > 0 ? '+' : '') + v;
        if (!S.set.eqOn) S.set.eqOn = true;
        applyEQ(); box.querySelector('#eqToggle').classList.toggle('on', S.set.eqOn);
        box.querySelectorAll('[data-preset]').forEach(b => b.classList.remove('on'));
      };
      box.onchange = () => { api('setSettings', {eq: S.set.eq, preamp: S.set.preamp, eqPreset: S.set.eqPreset, eqOn: S.set.eqOn}); renderChips(); };
      box.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => {
        S.set.eq = EQ_PRESETS[b.dataset.preset][1].slice(); S.set.eqPreset = b.dataset.preset; S.set.eqOn = true;
        applyEQ(); api('setSettings', {eq: S.set.eq, eqPreset: S.set.eqPreset, eqOn: true}); renderChips(); draw();
      });
    });
  };
  draw();
}
$('#eqBtn').onclick = openEQ;

/* ---------- поиск ---------- */
$$('#searchType button').forEach(b => b.onclick = () => {
  $$('#searchType button').forEach(x => x.classList.toggle('on', x === b));
  S.type = b.dataset.type; if (S.q) search(S.q);
});
$('#searchForm').onsubmit = e => {
  e.preventDefault(); const q = $('#q').value.trim(); if (!q) return;
  if (isSC(q)) return openUrl(q);
  search(q);
};
function renderRecent() {
  const r = JSON.parse(localStorage.recent || '[]');
  $('#recent').innerHTML = r.map(q => `<button data-recent="${esc(q)}">${esc(q)}</button>`).join('');
}
$('#recent').onclick = e => { const b = e.target.closest('[data-recent]'); if (b) { $('#q').value = b.dataset.recent; search(b.dataset.recent); } };
async function search(q, more) {
  S.q = q; S.offset = more ? S.offset + 30 : 0;
  if (!more) { const r = JSON.parse(localStorage.recent || '[]').filter(x => x !== q); r.unshift(q); localStorage.recent = JSON.stringify(r.slice(0, 8)); renderRecent(); }
  const box = $('#results');
  if (!more) box.innerHTML = skeleton(7);
  $('#more').classList.add('hidden');
  try {
    const res = await api('search', {type: S.type, q, offset: S.offset});
    if (S.type === 'tracks') {
      const all = (more ? S.lists.search : []).concat(res.items);
      box.innerHTML = all.length ? list('search', all, {title: 'Поиск: ' + q, kind: 'search'}) : empty('Ничего не нашлось. Попробуй другой запрос.');
    } else {
      const all = (more ? S.lists.searchP || [] : []).concat(res.items); S.lists.searchP = all;
      const users = S.type === 'users';
      box.innerHTML = all.length ? `<div class="grid">${all.map((p, i) => `<button class="pcard${users ? ' round' : ''}" data-url="${esc(p.url)}" style="animation-delay:${Math.min(i, 20) * 22}ms">
        ${p.artwork ? `<img loading="lazy" src="${esc(p.artwork)}" alt="">` : `<div class="ph">${users ? ICON.user : ICON.note}</div>`}
        <b>${esc(p.title)}</b><span>${users ? `${num(p.followers)} подписчиков · ${plural(p.count, 'трек', 'трека', 'треков')}` : `${esc(p.author)} · ${plural(p.count, 'трек', 'трека', 'треков')}`}</span></button>`).join('')}</div>` : empty('Ничего не нашлось.');
    }
    $('#more').classList.toggle('hidden', !res.more);
  } catch (err) { box.innerHTML = empty(err.message); }
}
$('#more').onclick = () => search(S.q, true);
document.addEventListener('click', e => { const c = e.target.closest('.pcard[data-url]'); if (c) openUrl(c.dataset.url); });
function openUrl(url) { $('#importUrl').value = url; show('import'); importTab('sc'); importUrl(url); }

/* ---------- импорт и страницы плейлистов ---------- */
$('#importForm').onsubmit = e => { e.preventDefault(); const u = $('#importUrl').value.trim(); if (u) importUrl(u); };
const isLikes = u => /soundcloud\.com\/[^/?#]+\/likes/i.test(String(u));
async function importUrl(url) {
  if (isLikes(url) && importTabNow !== 'likes') { $('#likesUrl').value = url; importTab('likes'); return importLikes(url); }
  const box = $('#importResult'); box.innerHTML = skeleton(8);
  try { const res = await api('resolve', url); box.innerHTML = playlistPage(res, 'import'); }
  catch (err) { box.innerHTML = empty(err.message); }
}
function playlistPage(p, key) {
  const meta = {id: p.id, kind: p.kind, title: p.title, author: p.author, artwork: p.artwork, url: p.url, vk: p.vk, liked: p.liked, likes: p.likes, key};
  S.meta[key] = meta;
  const saved = S.lib.playlists.some(x => String(x.id) === String(p.id));
  const total = p.tracks.reduce((a, t) => a + (t.duration || 0), 0);
  const free = p.tracks.filter(t => t.downloadable).length;
  const label = p.kind === 'track' ? 'ТРЕК' : p.liked ? 'ИЗБРАННОЕ' : p.kind === 'local' ? 'МОЙ ПЛЕЙЛИСТ' : p.kind === 'vk' ? 'ВКОНТАКТЕ' : p.likes ? 'ЛАЙКИ SOUNDCLOUD' : 'ПЛЕЙЛИСТ';
  const art = p.artwork || p.tracks[0]?.artwork || '';
  return `<div class="phead"><div class="bg" style="background-image:url('${esc(art)}')"></div>
    ${art ? `<img src="${esc(art)}" alt="">` : `<div class="ph">${p.liked ? ICON.heart : ICON.list}</div>`}
    <div style="min-width:0"><small>${label}</small><h1>${esc(p.title)}</h1>
      <div class="muted">${p.author ? esc(p.author) + ' · ' : ''}${plural(p.tracks.length, 'трек', 'трека', 'треков')} · ${fmt(total)}${p.likes ? ' · последние лайки, новые сверху' : ''}</div>
      <div class="btns">
        <button class="big-play" data-pl="play" data-key="${key}" title="Слушать">${ICON.play}</button>
        <button class="ghost" data-pl="shuffle" data-key="${key}">Перемешать</button>
        <button class="ghost" data-pl="queue" data-key="${key}">В очередь</button>
        ${p.kind === 'playlist' && !p.liked ? `<button class="ghost" data-pl="save" data-key="${key}">${saved ? 'Удалить из библиотеки' : '+ В библиотеку'}</button>` : ''}
        ${saved && key === 'lib' ? `<button class="ghost" data-pl="refresh" data-key="${key}">Обновить</button>` : ''}
        ${p.kind === 'local' ? `<button class="ghost" data-pl="rename" data-key="${key}">Переименовать</button><button class="ghost danger" data-pl="delete" data-key="${key}">Удалить</button>` : ''}
        ${p.likes && p.tracks.length ? `<button class="ghost" data-pl="tolocal" data-key="${key}">+ Сохранить как мой плейлист</button>` : ''}
        ${p.kind === 'vk' && p.tracks.length ? `<button class="ghost" data-pl="tolocal" data-key="${key}">+ Сохранить как мой плейлист</button><button class="ghost" data-pl="tosc" data-key="${key}" title="Найти эти треки на SoundCloud">Найти на SoundCloud</button>` : ''}
        ${free ? `<button class="ghost" data-pl="dlall" data-key="${key}">Скачать доступные (${free})</button>` : ''}
      </div></div></div>
      ${p.tracks.length > 12 ? `<div class="filter-row"><input class="field" data-filter="${key}" placeholder="Фильтр по названию или артисту"></div>` : ''}
      <div data-holder="${key}">${p.tracks.length ? list(key, p.tracks) : empty(p.kind === 'local' ? 'Добавляй треки кнопкой «+» на обложке или через меню трека.' : 'Тут пока пусто.')}</div>`;
}
document.addEventListener('input', e => {
  const f = e.target.dataset?.filter; if (!f) return;
  const q = e.target.value.toLowerCase();
  $$(`.track[data-key="${f}"]`).forEach(r => {
    const t = S.lists[f][+r.dataset.i];
    r.style.display = !q || (t.title + ' ' + t.artist).toLowerCase().includes(q) ? '' : 'none';
  });
});
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-pl]'); if (!b) return;
  const key = b.dataset.key, tracks = S.lists[key] || [], meta = S.meta[key];
  const a = b.dataset.pl;
  if (a === 'play') playList(tracks, 0, meta);
  if (a === 'shuffle') { playList(tracks, Math.floor(Math.random() * tracks.length), meta); if (!S.shuffle) toggleShuffle(); }
  if (a === 'queue') addToQueue(tracks);
  if (a === 'dlall') tracks.filter(t => t.downloadable).forEach(download);
  if (a === 'tolocal') { const pl = {id: 'l' + Date.now().toString(36), title: meta.title || 'Мой плейлист', tracks: tracks.slice(), created: Date.now()}; if (S.lib.local.some(x => x.title === pl.title)) pl.title += ' · ' + new Date().toLocaleDateString('ru-RU'); S.lib.local.unshift(pl); saveLib(); toast(`Сохранено: «${pl.title}» — ${plural(tracks.length, 'трек', 'трека', 'треков')}`); }
  if (a === 'tosc') { $$('#importTabs button').find(x => x.dataset.tab === 'list').click(); $('#listName').value = meta.title || 'Из ВКонтакте'; $('#listText').value = tracks.map(t => `${t.artist} — ${t.title}`).join('\n'); toast('Список перенесён — нажми «Найти и создать плейлист»'); }
  if (a === 'save') {
    const i = S.lib.playlists.findIndex(x => String(x.id) === String(meta.id));
    if (i >= 0) { S.lib.playlists.splice(i, 1); b.textContent = '+ В библиотеку'; toast('Удалено из библиотеки'); }
    else { S.lib.playlists.unshift({...meta, tracks, saved: Date.now()}); b.textContent = 'Удалить из библиотеки'; toast('Плейлист сохранён'); }
    saveLib();
  }
  if (a === 'refresh') {
    b.disabled = true; b.textContent = 'Обновляю…';
    try {
      const res = await api('resolve', meta.url);
      const p = S.lib.playlists.find(x => String(x.id) === String(meta.id)); Object.assign(p, {tracks: res.tracks, title: res.title, artwork: res.artwork});
      saveLib(); openLib(String(meta.id)); toast('Плейлист обновлён');
    } catch (err) { toast(err.message, true); b.disabled = false; b.textContent = 'Обновить'; }
  }
  if (a === 'rename') {
    const p = S.lib.local.find(x => x.id === meta.id); const n = await ask('Название плейлиста', p.title);
    if (n) { p.title = n; saveLib(); openLib(p.id); }
  }
  if (a === 'delete') {
    if (!await confirmBox('Удалить плейлист?', `«${meta.title}» будет удалён без возможности восстановления.`)) return;
    S.lib.local = S.lib.local.filter(x => x.id !== meta.id); saveLib(); show('library'); toast('Плейлист удалён');
  }
});

/* ---------- библиотека и свои плейлисты ---------- */
async function loadLib() { try { S.lib = await api('getLibrary'); } catch (e) { /* пусто */ } renderSide(); }
let libT;
function saveLib() { clearTimeout(libT); libT = setTimeout(() => api('saveLibrary', S.lib).catch(e => toast(e.message, true)), 200); renderSide(); }
function likedMeta() { return {id: 'liked', kind: 'playlist', liked: true, title: 'Избранное', author: '', artwork: S.lib.liked[0]?.artwork || '', tracks: S.lib.liked}; }
function renderSide() {
  const it = (id, title, sub, art, icon) => `<button data-open="${esc(id)}" title="${esc(title)}">${art ? `<img src="${esc(art)}" alt="">` : `<div class="ph">${icon || ICON.list}</div>`}<span>${esc(title)}<small>${esc(sub)}</small></span></button>`;
  $('#sidePlaylists').innerHTML = it('liked', 'Избранное', plural(S.lib.liked.length, 'трек', 'трека', 'треков'), '', ICON.heart)
    + S.lib.local.map(p => it(p.id, p.title, 'Мой · ' + plural(p.tracks.length, 'трек', 'трека', 'треков'), p.tracks[0]?.artwork)).join('')
    + S.lib.playlists.map(p => it(p.id, p.title, p.author || 'SoundCloud', p.artwork)).join('');
}
function findPlaylist(id) {
  if (id === 'liked') return likedMeta();
  const l = S.lib.local.find(x => x.id === id); if (l) return {...l, kind: 'local', author: ''};
  return S.lib.playlists.find(x => String(x.id) === id);
}
function openLib(id) {
  const p = findPlaylist(id); if (!p) return;
  show('library'); $('#libraryBody').innerHTML = playlistPage(p, 'lib');
  $$('.side-list button').forEach(b => b.classList.toggle('on', b.dataset.open === id));
}
document.addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) openLib(b.dataset.open); });
function renderLibrary() {
  const cards = [likedMeta(), ...S.lib.local.map(p => ({...p, kind: 'local'})), ...S.lib.playlists];
  $('#libraryBody').innerHTML = `<div class="head-row"><h1>Библиотека</h1><div class="sp"></div><button class="ghost" id="libNew">+ Новый плейлист</button></div>
    <p class="muted" style="margin-bottom:20px">Свои плейлисты, сохранённые с SoundCloud и избранное. Всё хранится на этом компьютере.</p>
    <div class="grid">${cards.map((p, i) => { const art = p.artwork || p.tracks[0]?.artwork; return `<button class="pcard" data-open="${esc(p.id)}" style="animation-delay:${i * 22}ms">
      ${art ? `<img src="${esc(art)}" alt="">` : `<div class="ph">${p.liked ? ICON.heart : ICON.list}</div>`}<b>${esc(p.title)}</b><span>${p.kind === 'local' ? 'Мой плейлист · ' : ''}${plural(p.tracks.length, 'трек', 'трека', 'треков')}</span></button>`; }).join('')}</div>`;
  $('#libNew').onclick = () => newPlaylist();
}
async function newPlaylist(withTracks) {
  const name = await ask('Новый плейлист', 'Мой плейлист ' + (S.lib.local.length + 1), 'Создать');
  if (!name) return null;
  const p = {id: 'l' + Date.now().toString(36), title: name, tracks: (withTracks || []).slice(), created: Date.now()};
  S.lib.local.unshift(p); saveLib(); toast(withTracks ? `Создан «${name}» и добавлено треков: ${withTracks.length}` : `Плейлист «${name}» создан`);
  if (S.view === 'library') renderLibrary();
  return p;
}
$('#newPlaylist').onclick = () => newPlaylist();
function addToPlaylist(p, tracks) {
  const ids = new Set(p.tracks.map(t => t.id)); const add = tracks.filter(t => !ids.has(t.id));
  p.tracks.push(...add); saveLib();
  toast(add.length ? `Добавлено в «${p.title}»` : 'Уже есть в этом плейлисте');
}
function addToPlaylistMenu(tracks, x, y) {
  popMenu([{head: 'Добавить в плейлист'}, {label: 'Новый плейлист…', icon: ICON.plus, fn: () => newPlaylist(tracks)},
    ...(S.lib.local.length ? ['-'] : []),
    ...S.lib.local.map(p => ({label: p.title, icon: ICON.list, hint: String(p.tracks.length), fn: () => addToPlaylist(p, tracks)}))], x, y);
}
function removeFromLocal(id, i) {
  const p = S.lib.local.find(x => x.id === id); if (!p) return;
  p.tracks.splice(i, 1); saveLib(); openLib(id);
}
function toggleLike(t) {
  if (liked(t.id)) { S.lib.liked = S.lib.liked.filter(x => x.id !== t.id); toast('Убрано из избранного'); }
  else { S.lib.liked.unshift(t); toast('Добавлено в избранное ♥'); }
  saveLib(); syncLike();
}
function refreshLists() { $$('.track[data-key]').forEach(r => { const t = S.lists[r.dataset.key]?.[+r.dataset.i]; const b = r.querySelector('[data-act=like]'); if (t && b) b.classList.toggle('on', liked(t.id)); }); }

/* ---------- очередь ---------- */
function shuffled(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function playList(tracks, i, meta) {
  const start = tracks[i];
  let list = tracks.filter(t => t.streamable !== false);
  if (S.set.skipPreviews) list = list.filter(t => !t.snippet || t === start);
  if (!list.length) return toast('В этом списке нет доступных для прослушивания треков', true);
  S.orig = list.slice();
  S.queue = list.slice();
  S.idx = Math.max(0, S.queue.indexOf(start));
  if (S.shuffle) { const cur = S.queue[S.idx]; S.queue = [cur, ...shuffled(S.queue.filter(t => t !== cur))]; S.idx = 0; }
  S.source = meta ? {title: meta.title || 'Плейлист', artwork: meta.artwork || list[0].artwork, open: meta.key === 'lib' ? {lib: String(meta.id)} : meta.kind === 'files' ? {view: 'files'} : meta.vk ? {vk: meta.vk} : meta.url ? {url: meta.url} : null}
    : {title: 'Подборка', artwork: list[0].artwork};
  load();
}
function addToQueue(tracks) {
  tracks = tracks.filter(t => t.streamable !== false);
  if (!tracks.length) return;
  const wasEmpty = !S.queue.length;
  S.queue.push(...tracks); S.orig.push(...tracks);
  if (wasEmpty) { S.idx = 0; S.source = {title: 'Очередь', artwork: tracks[0].artwork}; load(); }
  renderQueue(); renderSource(); toast(tracks.length > 1 ? `В очередь добавлено: ${tracks.length}` : 'Добавлено в очередь');
  saveState();
}
function playNext(t) {
  if (!S.queue.length) return addToQueue([t]);
  S.queue.splice(S.idx + 1, 0, t); S.orig.push(t); renderQueue(); renderSource(); toast('Будет следующим'); saveState();
}
function removeFromQueue(i) {
  if (i === S.idx) return toast('Этот трек сейчас играет');
  const [t] = S.queue.splice(i, 1); if (i < S.idx) S.idx--;
  const j = S.orig.indexOf(t); if (j >= 0) S.orig.splice(j, 1);
  renderQueue(); renderSource(); saveState();
}
function toggleShuffle() {
  S.shuffle = !S.shuffle;
  const cur = S.queue[S.idx];
  if (S.queue.length > 1) {
    if (S.shuffle) { S.orig = S.queue.slice(); const before = S.queue.slice(0, S.idx + 1); S.queue = before.concat(shuffled(S.queue.slice(S.idx + 1))); }
    else { const set = new Set(S.queue); S.queue = S.orig.filter(t => set.has(t)); S.idx = Math.max(0, S.queue.indexOf(cur)); }
  }
  syncModes(); renderQueue(); toast(S.shuffle ? 'Перемешивание включено' : 'Перемешивание выключено'); saveState();
}
function cycleRepeat() {
  S.repeat = {off: 'all', all: 'one', one: 'off'}[S.repeat];
  syncModes(); toast({off: 'Повтор выключен', all: 'Повтор очереди', one: 'Повтор трека'}[S.repeat]); saveState();
}
$('#qClear').onclick = () => { const cur = S.queue[S.idx]; S.queue = cur ? [cur] : []; S.orig = S.queue.slice(); S.idx = cur ? 0 : -1; renderQueue(); renderSource(); saveState(); };
$('#qShuffleNow').onclick = () => { if (S.queue.length < 3) return; S.queue = S.queue.slice(0, S.idx + 1).concat(shuffled(S.queue.slice(S.idx + 1))); renderQueue(); toast('Порядок перемешан'); saveState(); };

function renderQueue() {
  if (S.view !== 'now') return;
  S.lists.queue = S.queue; S.meta.queue = {kind: 'queue'};
  const left = S.queue.slice(S.idx + 1).reduce((a, t) => a + (t.duration || 0), 0);
  $('#qInfo').textContent = S.queue.length ? `${plural(S.queue.length, 'трек', 'трека', 'треков')} · осталось ${fmt(left + Math.max(0, (S.cur?.duration || 0) - audio.currentTime * 1000))}` : '';
  $('#npQueue').innerHTML = S.queue.length ? S.queue.map((t, i) => `<div class="track qrow${i === S.idx ? ' playing' : ''}${i < S.idx ? ' played' : ''}" draggable="true" data-key="queue" data-i="${i}" data-id="${esc(t.id)}">
    <img class="cover" loading="lazy" src="${esc(t.artwork)}" alt="">
    <div class="info"><b>${esc(t.title)}${srcTag(t)}</b><span>${esc(t.artist)}</span></div>
    <div class="acts"><button class="icon${liked(t.id) ? ' on' : ''}" data-act="like" title="В избранное">${ICON.heart}</button>
      <button class="icon" data-act="menu" title="Ещё"><svg viewBox="0 0 24 24" class="fill"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></button>
      <button class="icon" data-act="rmq" title="Убрать из очереди">${ICON.x}</button></div>
    <span class="dur">${i === S.idx ? '<span class="eqbars"><i></i><i></i><i></i></span>' : fmt(t.duration)}</span></div>`).join('')
    : empty('Очередь пуста. Найди трек во вкладке «Поиск» или открой плейлист из библиотеки.');
  const cur = $('#npQueue .track.playing');
  if (cur && !renderQueue.scrolled) { renderQueue.scrolled = true; cur.scrollIntoView({block: 'nearest'}); }
}
// перетаскивание треков в очереди
let dragI = -1;
$('#npQueue').addEventListener('dragstart', e => { const r = e.target.closest('.track'); if (!r) return; dragI = +r.dataset.i; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
$('#npQueue').addEventListener('dragend', () => { dragI = -1; $$('#npQueue .track').forEach(r => r.classList.remove('dragging', 'drop-before')); });
$('#npQueue').addEventListener('dragover', e => {
  if (dragI < 0) return; e.preventDefault();
  $$('#npQueue .track').forEach(r => r.classList.remove('drop-before'));
  const r = e.target.closest('.track'); if (r) r.classList.add('drop-before');
});
$('#npQueue').addEventListener('drop', e => {
  e.preventDefault(); const r = e.target.closest('.track'); if (dragI < 0 || !r) return;
  let to = +r.dataset.i; if (to === dragI) return;
  const cur = S.queue[S.idx]; const [t] = S.queue.splice(dragI, 1); if (to > dragI) to--;
  S.queue.splice(to, 0, t); S.idx = S.queue.indexOf(cur); renderQueue(); saveState();
});

/* ---------- плеер ---------- */
let loadSeq = 0, skipGuard = 0, playedOnce = false;
async function load(startAt = 0, autoplay = true, fmt = 0) {
  const t = S.queue[S.idx]; if (!t) return;
  const seq = ++loadSeq;
  if (!fmt) { S.cur = t; S.wave = []; renderNow(); markPlaying(); renderQueue(); renderQueue.scrolled = false; if (window.Social) Social.onTrack(t, !!S.autoAdv); }
  S.autoAdv = false;
  if (S.set.skipPreviews && t.snippet && skipGuard < S.queue.length) { skipGuard++; return next(true); }
  if (!fmt && S.set.progressStyle === 'wave') fetchWave(t, seq);
  // если формат не заиграл — пробуем следующий, потом переходим к следующему треку
  const fail = () => {
    if (seq !== loadSeq) return;
    const pos = (audio.currentTime || 0) * 1000 || startAt;
    if (S.fmt && S.fmt.index + 1 < S.fmt.total && fmt < 4) { load(pos, true, S.fmt.index + 1); return; }
    toast('Не удалось воспроизвести трек, переключаю', true);
    if (skipGuard++ < 5) setTimeout(() => seq === loadSeq && next(true), 1200);
  };
  S.onFail = fail;
  try {
    let s;
    if (t.source === 'local') {
      const [ok] = await api('filesExist', [t.path]); if (seq !== loadSeq) return;
      if (!ok) throw new Error('Файл не найден: ' + (t.path || '').split(/[\\/]/).pop());
      s = {url: t.src, hls: false, index: 0, total: 1};
    } else if (t.source === 'vk') s = await api('vkStream', t.vkId);
    else s = await api('stream', {id: t.id, skip: fmt});
    if (seq !== loadSeq) return;
    S.fmt = s;
    if (S.hls) { S.hls.destroy(); S.hls = null; }
    audio.crossOrigin = 'anonymous';
    if (s.hls && window.Hls && Hls.isSupported()) {
      const h = S.hls = new Hls({startPosition: startAt ? startAt / 1000 : -1, enableWorker: true, maxBufferLength: 30, maxMaxBufferLength: 60, backBufferLength: 30, fragLoadingMaxRetry: 4, manifestLoadingMaxRetry: 3});
      let recovered = false;
      h.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal || seq !== loadSeq) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; h.recoverMediaError(); return; }
        fail();
      });
      h.loadSource(s.url); h.attachMedia(audio);
    } else {
      audio.src = s.url;
      if (startAt) audio.addEventListener('loadedmetadata', () => { audio.currentTime = startAt / 1000; }, {once: true});
    }
    audio.defaultPlaybackRate = audio.playbackRate = +S.set.speed || 1;
    if (autoplay) { await play(); if (!fmt) notifyTrack(t); }
    audio.addEventListener('playing', () => { if (seq === loadSeq) skipGuard = 0; }, {once: true});
  } catch (err) {
    if (seq !== loadSeq) return;
    toast(err.message, true);
    if (skipGuard++ < 5) setTimeout(() => seq === loadSeq && next(true), 1500);
  }
  saveState();
}
function reloadCurrent() { const pos = audio.currentTime * 1000, playing = !audio.paused; load(pos, playing); }

// плавная громкость
let rampId = 0;
function targetVol() { return S.muted ? 0 : S.vol * S.vol; } // квадратичная кривая звучит естественнее
function ramp(to, ms) {
  const id = ++rampId, from = audio.volume, t0 = performance.now();
  return new Promise(res => {
    const step = now => {
      if (id !== rampId) return res(false);
      const k = Math.min(1, (now - t0) / ms); audio.volume = clamp(from + (to - from) * k, 0, 1);
      k < 1 ? requestAnimationFrame(step) : res(true);
    };
    requestAnimationFrame(step);
  });
}
async function play() {
  if (AC && AC.state === 'suspended') AC.resume();
  const fade = S.set.fade;
  if (fade) audio.volume = 0; else { rampId++; audio.volume = targetVol(); }
  try { await audio.play(); } catch (e) { if (e.name !== 'AbortError') console.warn(e); }
  if (fade) ramp(targetVol(), S.set.fadeMs);
  playedOnce = true;
}
async function pause() {
  if (S.set.fade && !audio.paused) { const ok = await ramp(0, S.set.fadeMs); if (!ok) return; }
  audio.pause(); audio.volume = targetVol();
}
function togglePlay() {
  if (!S.queue.length) return toast('Очередь пуста — найди что-нибудь послушать');
  if (!audio.currentSrc && !S.hls) return load(S.pendingPos || 0, true).then(() => { S.pendingPos = 0; });
  audio.paused ? play() : pause();
}
function next(auto) {
  if (!S.queue.length) return;
  S.autoAdv = !!auto;
  if (auto && S.repeat === 'one') { audio.currentTime = 0; play(); return; }
  if (auto && S.sleep && S.sleep.endOfTrack) { S.sleep = null; renderChips(); audio.pause(); toast('Таймер сна: воспроизведение остановлено'); return; }
  if (S.idx + 1 < S.queue.length) S.idx++;
  else if (S.repeat === 'all' || !auto) { S.idx = 0; if (S.shuffle && S.queue.length > 2) S.queue = shuffled(S.queue); }
  else { audio.pause(); audio.currentTime = 0; return; }
  load();
}
function prev() {
  if (audio.currentTime > 3 || S.idx <= 0) { audio.currentTime = 0; return; }
  S.idx--; load();
}
function seekTo(sec) { if (isFinite(audio.duration)) audio.currentTime = clamp(sec, 0, audio.duration - .2); syncProgress(); }
function seekBy(d) { seekTo(audio.currentTime + d); }

const ACT = {toggle: togglePlay, next: () => next(false), prev, shuffle: toggleShuffle, repeat: cycleRepeat, mute: toggleMute,
  like: () => { if (S.cur) toggleLike(S.cur); refreshLists(); }, volup: () => setVolume(S.vol + S.set.volumeStep / 100), voldown: () => setVolume(S.vol - S.set.volumeStep / 100)};
document.addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (b && ACT[b.dataset.p]) ACT[b.dataset.p](); });
ACT.trim = () => {
  window.sd.trim && window.sd.trim();
  if (vc) vc.clearRect(0, 0, vc.width, vc.height);
};
window.sd.on('cmd', c => ACT[c] && ACT[c]());
window.sd.on('discord', d => {
  const was = S.discord.status; S.discord = d;
  if (d.status === 'badid' && was !== 'badid') toast('Discord не принял ID приложения — проверь его в настройках', true);
  if (d.status === 'on' && was !== 'on') toast('Discord подключён');
  const el = $('#settingsBody .dstat');
  if (el) { const st = DSTAT[d.status] || DSTAT.off; el.className = 'dstat ' + st[0]; el.innerHTML = '<i></i>' + esc(st[1] + (d.status === 'on' && d.user ? ' · ' + d.user : '')); }
});
document.addEventListener('visibilitychange', () => document.body.classList.toggle('bg-idle', document.hidden && !!S.set.trimMemory));

audio.addEventListener('play', syncPlayState);
audio.addEventListener('pause', syncPlayState);
audio.addEventListener('ended', () => next(true));
audio.addEventListener('durationchange', syncProgress);
audio.addEventListener('error', () => { if (audio.currentSrc && !S.hls && S.onFail) S.onFail(); });
// поток «завис» (обрыв сети) — через 15 с без продвижения переоткрываем его на том же месте
let stallT;
audio.addEventListener('waiting', () => { clearTimeout(stallT); stallT = setTimeout(() => { if (!audio.paused && audio.readyState < 3 && S.cur) { toast('Связь прервалась, переподключаюсь…'); reloadCurrent(); } }, 15000); });
audio.addEventListener('playing', () => clearTimeout(stallT));
function syncPlayState() {
  const playing = !audio.paused;
  document.body.classList.toggle('playing', playing);
  $$('.icon.play .pi, .icon.play svg').forEach(svg => { svg.innerHTML = playing ? '<path d="M6.5 4h4v16h-4zM13.5 4h4v16h-4z"/>' : '<path d="M7 4.5v15l13-7.5z"/>'; });
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  sendPlayer();
}
// состояние плеера для трея, панели задач и Discord
function sendPlayer() {
  const c = S.cur || {}, d = isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : (c.duration || 0);
  api('player', {title: c.title || '', artist: c.artist || '', playing: !audio.paused && !!c.title, artwork: /^https:/.test(c.artwork || '') ? c.artwork : '',
    url: c.url || '', album: c.album || '', duration: Math.round(d), position: Math.round((audio.currentTime || 0) * 1000), source: c.source || 'sc'}).catch(() => {});
}
audio.addEventListener('seeked', sendPlayer);
audio.addEventListener('durationchange', () => { if (!audio.paused) sendPlayer(); });
function syncModes() {
  $$('[data-p=shuffle]').forEach(b => b.classList.toggle('on', S.shuffle));
  $$('[data-p=repeat]').forEach(b => { b.classList.toggle('on', S.repeat !== 'off'); b.classList.toggle('rep-one', S.repeat === 'one'); b.title = {off: 'Повтор выключен', all: 'Повтор очереди', one: 'Повтор трека'}[S.repeat]; });
}
function syncLike() {
  const on = !!S.cur && liked(S.cur.id);
  ['#npLike', '#bLike', '#mLike'].forEach(s => $(s).classList.toggle('on', on));
}
$('#npLike').onclick = $('#bLike').onclick = $('#mLike').onclick = () => ACT.like();
$('.np-cover').addEventListener('click', e => { if (!e.target.closest('button')) Extra.show(); });
$('.np-cover').title = 'Нажми — останется только обложка';
$('#npAdd').onclick = e => { if (!S.cur) return toast('Сначала включи трек'); const r = e.currentTarget.getBoundingClientRect(); addToPlaylistMenu([S.cur], r.right + 230, r.top - 10); };

// громкость
function setVolume(v, save = true) {
  S.vol = clamp(+v, 0, 1); if (S.vol > 0) S.muted = false;
  rampId++; audio.volume = targetVol();
  const pct = Math.round(S.vol * 100), shown = S.muted ? 0 : pct;
  $$('[data-vol]').forEach(r => { r.value = S.muted ? 0 : S.vol; r.style.setProperty('--v', shown + '%'); });
  $('#volVal').textContent = shown;
  document.body.classList.toggle('vol-off', S.muted || S.vol === 0);
  document.body.classList.toggle('vol-lo', !S.muted && S.vol > 0 && S.vol < .5);
  if (save) { clearTimeout(setVolume.t); setVolume.t = setTimeout(() => api('setSettings', {volume: S.vol}), 400); }
}
function toggleMute() { S.muted = !S.muted; if (!S.muted && S.vol === 0) S.vol = .5; setVolume(S.vol); }
$$('[data-vol]').forEach(r => {
  r.addEventListener('input', () => setVolume(r.value));
  r.parentElement.addEventListener('wheel', e => { e.preventDefault(); setVolume(S.vol + (e.deltaY < 0 ? 1 : -1) * S.set.volumeStep / 100); }, {passive: false});
});

// полосы прогресса
const BARS = [['#pbar', '#pbarFill'], ['#bBar', '#bFill'], ['#mBar', '#mFill']];
function syncProgress() {
  const d = isFinite(audio.duration) && audio.duration ? audio.duration : (S.cur?.duration || 0) / 1000;
  const c = audio.currentTime || 0, p = d ? clamp(c / d, 0, 1) : 0;
  for (const [, fill] of BARS) $(fill).style.width = p * 100 + '%';
  $('#pbarKnob').style.left = p * 100 + '%';
  let buf = 0; try { if (audio.buffered.length) buf = audio.buffered.end(audio.buffered.length - 1) / d; } catch (e) { /* нет */ }
  $('#pbarBuf').style.width = clamp(buf, 0, 1) * 100 + '%';
  $('#npCur').textContent = $('#bCur').textContent = fmt(c * 1000);
  $('#npDur').textContent = $('#bDur').textContent = fmt(d * 1000);
  if (S.set.progressStyle === 'wave' && S.view === 'now') drawWave();
}
BARS.forEach(([bar]) => {
  const el = $(bar);
  const at = e => { const r = el.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1); };
  el.addEventListener('pointerdown', e => {
    el.setPointerCapture(e.pointerId); el.classList.add('drag');
    const move = ev => { const d = audio.duration || (S.cur?.duration || 0) / 1000; const p = at(ev); el.querySelector('i').style.width = p * 100 + '%'; if (bar === '#pbar') $('#pbarKnob').style.left = p * 100 + '%'; el._p = p * d; };
    move(e);
    const up = () => { el.classList.remove('drag'); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); seekTo(el._p); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  });
  if (bar === '#pbar') el.addEventListener('mousemove', e => { const p = at(e), d = audio.duration || (S.cur?.duration || 0) / 1000; const tip = $('#pbarTip'); tip.style.left = p * 100 + '%'; tip.textContent = fmt(p * d * 1000); });
});
let lastSave = 0, lastQ = 0, rafOn = false;
function slowTick() {
  const now = performance.now();
  if (!audio.paused) {
    if (document.hidden || S.set.eco) syncProgress();
    if (now - lastSave > 5000) { lastSave = now; saveState(); if ('mediaSession' in navigator && isFinite(audio.duration)) try { navigator.mediaSession.setPositionState({duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: audio.playbackRate}); } catch (e) { /* ок */ } }
    if (now - lastQ > 15000 && !document.hidden) { lastQ = now; if (S.view === 'now') $('#qInfo').textContent = $('#qInfo').textContent.replace(/осталось .*/, 'осталось ' + fmt(S.queue.slice(S.idx + 1).reduce((a, t) => a + (t.duration || 0), 0) + Math.max(0, (S.cur?.duration || 0) - audio.currentTime * 1000))); }
  }
  if (S.sleep && S.sleep.until) {
    if (Date.now() >= S.sleep.until) { S.sleep = null; pause(); toast('Таймер сна: спокойной ночи'); renderChips(); }
    else if (!document.hidden) renderChips();
  }
  startRaf();
}
setInterval(slowTick, 1000);
function startRaf() {
  if (rafOn || audio.paused || document.hidden || S.set.eco) return;
  rafOn = true;
  let last = 0;
  (function frame(now) {
    if (audio.paused || document.hidden || S.set.eco) { rafOn = false; return; }
    if (now - last > 120) { last = now; syncProgress(); } // ~8 раз в секунду — плавно и дёшево
    requestAnimationFrame(frame);
  })(0);
}
audio.addEventListener('play', startRaf);
audio.addEventListener('seeked', syncProgress);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { syncProgress(); startRaf(); } });

// волна
const cv = $('#wave'), cx = cv.getContext('2d');
async function fetchWave(t, seq) {
  let w = [];
  try { if (t.waveform) w = await api('waveform', t.waveform); } catch (e) { /* нет волны */ }
  if (!w.length) { let x = [...String(t.id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7) || 1; w = Array.from({length: 160}, () => (x = (x * 7919 + 13) % 9973) / 9973 * .6 + .2); }
  if (seq === loadSeq) { S.wave = w; drawWave(); }
}
let hoverP = -1;
function drawWave() {
  if (cv.classList.contains('hidden')) return;
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight; if (!W) return;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, W, H);
  const cs = getComputedStyle(document.body), w = S.wave.length ? S.wave : Array(120).fill(.08);
  const fg = cs.getPropertyValue('--accent').trim() || '#fff', bg = cs.getPropertyValue('--track').trim(), hv = cs.getPropertyValue('--line2').trim();
  const bars = Math.floor(W / 4), prog = audio.duration ? audio.currentTime / audio.duration : 0;
  for (let i = 0; i < bars; i++) {
    const v = w[Math.floor(i / bars * w.length)] || .05, h = Math.max(2, v * (H - 4)), p = i / bars;
    cx.fillStyle = p < prog ? fg : hoverP >= 0 && p < hoverP ? hv : bg;
    cx.beginPath(); cx.roundRect ? cx.roundRect(i * 4, (H - h) / 2, 2.5, h, 1.2) : cx.rect(i * 4, (H - h) / 2, 2.5, h); cx.fill();
  }
}
cv.onmousemove = e => { hoverP = e.offsetX / cv.clientWidth; drawWave(); };
cv.onmouseleave = () => { hoverP = -1; drawWave(); };
cv.onclick = e => { if (audio.duration) seekTo(e.offsetX / cv.clientWidth * audio.duration); };
addEventListener('resize', () => requestAnimationFrame(drawWave));

/* ---------- экран «Сейчас играет» ---------- */
function renderNow() {
  const t = S.cur;
  const title = t ? t.title : 'Ничего не играет';
  const len = title.length;
  const npt = $('#npTitle'); npt.textContent = title;
  npt.style.fontSize = Math.round((len <= 18 ? 54 : len <= 30 ? 48 : len <= 45 ? 42 : len <= 70 ? 34 : 28) * (+S.set.titleScale || 1)) + 'px';
  const a = $('#npArtist');
  if (t) { a.textContent = (t.source ? '' : '@') + t.artist; t.artistUrl ? a.setAttribute('href', t.artistUrl) : a.removeAttribute('href'); }
  else { a.textContent = 'Найди трек во вкладке «Поиск»'; a.removeAttribute('href'); }
  const art = t?.artwork || '';
  $('#npArt').src = art; $('.np-cover').classList.toggle('has', !!art);
  $('#bArt').src = art; $('#mArt').src = art;
  $('#bTitle').textContent = $('#mTitle').textContent = title;
  $('#bArtist').textContent = $('#mArtist').textContent = t ? t.artist : 'Выбери трек';
  applyBackdrop();
  document.title = t ? `${t.title} · Sonora` : 'Sonora';
  if ('mediaSession' in navigator && t) navigator.mediaSession.metadata = new MediaMetadata({title: t.title, artist: t.artist, album: S.source?.title || 'Sonora', artwork: art ? [{src: art, sizes: '500x500', type: 'image/jpeg'}] : []});
  syncLike(); renderSource(); renderChips(); syncProgress();
  S.coverColor = null; applyAccentFromCover(art);
}
function renderSource() {
  const s = S.source;
  $('#npSrcTitle').textContent = s ? s.title : 'Очередь пуста';
  $('#npSrcArt').src = s?.artwork || '';
  $('#npSrcCount').textContent = S.queue.length;
}
$('#npSource').onclick = () => {
  const o = S.source?.open; if (!o) return;
  if (o.lib) openLib(o.lib); else if (o.view) show(o.view); else if (o.vk) { show('import'); importTab('vk'); vkImport(o.vk); } else if (o.url) openUrl(o.url);
};
function renderChips() {
  const c = [];
  if (S.cur?.snippet) c.push('<span>Превью 30 сек</span>');
  if (+S.set.speed && +S.set.speed !== 1) c.push(`<span>Скорость ${(+S.set.speed).toFixed(2).replace(/\.?0+$/, '')}× <button data-chip="speed">✕</button></span>`);
  if (S.set.eqOn) c.push(`<span>EQ: ${esc(EQ_PRESETS[S.set.eqPreset]?.[0] || 'свой')} <button data-chip="eq">✕</button></span>`);
  if (S.set.mono) c.push('<span>Моно <button data-chip="mono">✕</button></span>');
  if (S.sleep) c.push(`<span>${ICON.moon.replace('<svg', '<svg style="width:13px;height:13px"')} ${S.sleep.endOfTrack ? 'Стоп после трека' : 'Сон через ' + fmt(S.sleep.until - Date.now())} <button data-chip="sleep">✕</button></span>`);
  $('#npChips').innerHTML = c.join('');
}
$('#npChips').onclick = e => {
  const b = e.target.closest('[data-chip]'); if (!b) return;
  const k = b.dataset.chip;
  if (k === 'speed') setSetting('speed', 1, true);
  if (k === 'eq') setSetting('eqOn', false, true);
  if (k === 'mono') setSetting('mono', false, true);
  if (k === 'sleep') { S.sleep = null; renderChips(); toast('Таймер сна выключен'); }
};
$('#moreBtn').onclick = e => {
  const r = e.currentTarget.getBoundingClientRect(), t = S.cur;
  const sp = +S.set.speed || 1;
  popMenu([
    {label: 'Таймер сна', icon: ICON.moon, hint: S.sleep ? 'вкл' : '', keep: true, fn: () => sleepMenu(r.right, r.bottom + 4)},
    {label: 'Скорость', icon: ICON.speed, hint: sp + '×', keep: true, fn: () => speedMenu(r.right, r.bottom + 4)},
    {label: 'Эквалайзер', icon: ICON.eq, hint: S.set.eqOn ? 'вкл' : 'выкл', fn: openEQ},
    '-',
    {label: 'Добавить в плейлист…', icon: ICON.list, disabled: !t, fn: () => addToPlaylistMenu([t], r.right, r.bottom + 4)},
    {label: 'Текст песни', icon: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 11h10M4 16h7"/><circle cx="17.5" cy="16.5" r="2.5"/><path d="M20 16.5V9"/></svg>', hint: 'T', disabled: !t, fn: () => Extra.lyrics()},
    {label: 'Только обложка', icon: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>', hint: 'клик по обложке', disabled: !t, fn: () => Extra.show()},
    {label: 'Скачать…', icon: ICON.down, disabled: !t, keep: true, fn: () => download(t, r.right, r.bottom + 4)},
    ...(t && t.source === 'local' ? [{label: 'Показать файл в папке', icon: ICON.folder, fn: () => api('showFile', t.path)}, {label: 'Изменить теги…', icon: ICON.edit, fn: () => editTrack(t)}] : [
      {label: t && t.source === 'vk' ? 'Открыть во ВКонтакте' : 'Открыть на SoundCloud', icon: ICON.ext, disabled: !t || !t.url, fn: () => api('openExternal', t.url)},
      {label: 'Копировать ссылку', icon: ICON.link, disabled: !t || !t.url, fn: () => api('copy', t.url).then(() => toast('Ссылка скопирована'))}]),
    {label: 'Визуализатор', icon: ICON.wave, hint: {off: 'выкл', bars: 'полосы', mirror: 'зеркало', ring: 'круг'}[S.set.visualizer || 'off'], fn: () => { const o = ['off', 'bars', 'mirror', 'ring']; setSetting('visualizer', o[(o.indexOf(S.set.visualizer || 'off') + 1) % o.length], true); }},
    {label: 'Сохранить очередь как плейлист', icon: ICON.plus, disabled: !S.queue.length, fn: () => newPlaylist(S.queue)},
  ], r.right, r.bottom + 4);
};
function sleepMenu(x, y) {
  const set = min => { S.sleep = min ? {until: Date.now() + min * 60000} : null; renderChips(); toast(min ? `Остановлю через ${min} мин` : 'Таймер сна выключен'); };
  popMenu([{head: 'Таймер сна'}, ...[10, 15, 30, 45, 60, 90].map(m => ({label: m + ' минут', fn: () => set(m)})),
    {label: 'После этого трека', fn: () => { S.sleep = {endOfTrack: true}; renderChips(); toast('Остановлю после текущего трека'); }},
    '-', {label: 'Выключить', disabled: !S.sleep, fn: () => set(0)}], x, y);
}
function speedMenu(x, y) {
  popMenu([{head: 'Скорость'}, ...[.5, .75, .9, 1, 1.1, 1.25, 1.5, 2].map(v => ({label: v + '×', on: +S.set.speed === v, hint: v === 1 ? 'обычная' : '', fn: () => setSetting('speed', v, true)}))], x, y);
}

// цвет из обложки
function applyAccentFromCover(url) {
  if (!url || !S.set.coverAccent) { applySettings(); return; }
  const im = new Image(); im.crossOrigin = 'anonymous';
  im.onload = () => {
    if (S.cur?.artwork !== url) return;
    try {
      const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d', {willReadFrequently: true});
      x.drawImage(im, 0, 0, 32, 32); const d = x.getImageData(0, 0, 32, 32).data;
      const buckets = Array.from({length: 18}, () => ({w: 0, r: 0, g: 0, b: 0}));
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
        const s = mx === mn ? 0 : (mx - mn) / (1 - Math.abs(2 * l - 1));
        if (s < .25 || l < .15 || l > .85) continue;
        let h = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4; h = (h * 60 + 360) % 360;
        const k = buckets[Math.floor(h / 20) % 18], w = s * (1 - Math.abs(l - .5));
        k.w += w; k.r += d[i] * w; k.g += d[i + 1] * w; k.b += d[i + 2] * w;
      }
      const best = buckets.reduce((a, b) => b.w > a.w ? b : a);
      S.coverColor = best.w > 4 ? normalizeAccent(best.r / best.w, best.g / best.w, best.b / best.w) : null;
    } catch (e) { S.coverColor = null; }
    applySettings();
  };
  im.onerror = () => applySettings();
  im.src = url;
}
function normalizeAccent(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s, l = (mx + mn) / 2;
  const dd = mx - mn; s = dd ? dd / (1 - Math.abs(2 * l - 1)) : 0;
  if (dd) h = mx === r ? ((g - b) / dd + 6) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
  h *= 60; s = Math.max(s, .6); l = S.set.theme === 'light' ? .45 : clamp(l, .58, .66);
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(h / 60 % 2 - 1)), m = l - c / 2;
  const [R, G, B] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [R, G, B].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}

function notifyTrack(t) {
  if (!S.set.notifications || document.hasFocus() || !playedOnce) return;
  try { new Notification(t.title, {body: t.artist, icon: t.artwork || undefined, silent: true}); } catch (e) { /* без уведомлений */ }
}
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', () => togglePlay()); ms.setActionHandler('pause', () => togglePlay());
  ms.setActionHandler('nexttrack', () => next(false)); ms.setActionHandler('previoustrack', prev);
  try { ms.setActionHandler('seekto', d => seekTo(d.seekTime)); } catch (e) { /* старые версии */ }
}

/* ---------- загрузки ---------- */
// меню «Скачать»: трек в MP3, обложка или название (сама логика — в immersive.js)
function download(t, x, y) {
  if (x === undefined) { const r = $('#moreBtn').getBoundingClientRect(); x = r.right; y = r.bottom + 4; }
  Extra.dlMenu(t, x, y);
}
window.sd.on('downloads', list => { S.dl = list; syncDl(); });
function syncDl() {
  const running = S.dl.filter(d => d.state === 'running').length;
  $('#dlBadge').textContent = running || '';
  if (S.view === 'downloads') drawDownloads();
}
async function renderDownloads() { try { S.dl = await api('downloads'); } catch (e) { /* пусто */ } syncDl(); drawDownloads(); }
function drawDownloads() {
  $('#dlList').innerHTML = S.dl.length ? S.dl.map(d => {
    const pct = d.state === 'done' ? 100 : d.total ? d.done / d.total * 100 : 6;
    const st = d.state === 'done' ? `Готово · ${esc(d.file)}${d.note ? ' · ' + esc(d.note) : ''} · <button data-show="${esc(d.path)}">Показать в папке</button>` : d.state === 'error' ? esc(d.error)
      : d.unit === 'seg' ? `Собираю из частей: ${d.done} / ${d.total}` : d.total ? `${(d.done / 1048576).toFixed(1)} / ${(d.total / 1048576).toFixed(1)} МБ` : 'Подготовка…';
    return `<div class="dl ${d.state}"><b>${esc(d.title)}</b><span class="st">${Math.round(pct)}%</span>
      <div class="bar"><i style="width:${pct}%"></i></div><span class="st">${st}</span></div>`;
  }).join('') : empty('Тут появятся скачанные треки.', ICON.down);
}
$('#dlList').onclick = e => { const b = e.target.closest('[data-show]'); if (b) api('showFile', b.dataset.show); };
$('#openFolder').onclick = () => api('openFolder');
$('#dlClear').onclick = () => api('clearDownloads');

/* ---------- сохранение состояния ---------- */
let stT;
function saveState() {
  if (window.Social) Social.onQueue();
  clearTimeout(stT);
  stT = setTimeout(() => {
    if (!S.set.resume) return;
    const from = Math.max(0, S.idx - 100), q = S.queue.slice(from, from + 600);
    api('saveState', {queue: q, idx: S.idx - from, pos: Math.floor((audio.currentTime || 0) * 1000), source: S.source, shuffle: S.shuffle, repeat: S.repeat}).catch(() => {});
  }, 300);
}
addEventListener('beforeunload', () => {
  if (!S.set.resume || !S.queue.length) return;
  const from = Math.max(0, S.idx - 100);
  window.sd.call('saveState', {queue: S.queue.slice(from, from + 600), idx: S.idx - from, pos: Math.floor((audio.currentTime || 0) * 1000), source: S.source, shuffle: S.shuffle, repeat: S.repeat});
});

/* ---------- клавиатура ---------- */
addEventListener('keydown', e => {
  if (e.key === 'Escape') { hidePop(); if (!$('#modal').classList.contains('hidden')) closeModal(); return; }
  if (e.target.matches('input:not([type=range]),textarea,select')) return;
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  const views = ['now', 'search', 'import', 'files', 'library', 'downloads', 'settings'];
  if (ctrl && (k === 'o' || k === 'щ')) { e.preventDefault(); addFiles('files'); return; }
  if (ctrl && /^[1-7]$/.test(e.key)) { e.preventDefault(); show(views[+e.key - 1]); return; }
  if (ctrl && (k === 'f' || k === 'а')) { e.preventDefault(); show('search'); $('#q').focus(); return; }
  if (ctrl && (k === 'm' || k === 'ь')) { e.preventDefault(); window.sd.win('mini'); return; }
  if (ctrl) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.code === 'ArrowRight') { e.preventDefault(); e.shiftKey ? next(false) : seekBy(+S.set.seekStep); }
  else if (e.code === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? prev() : seekBy(-S.set.seekStep); }
  else if (e.code === 'ArrowUp') { e.preventDefault(); ACT.volup(); }
  else if (e.code === 'ArrowDown') { e.preventDefault(); ACT.voldown(); }
  else if (e.code === 'KeyN') next(false);
  else if (e.code === 'KeyP') prev();
  else if (e.code === 'KeyM') toggleMute();
  else if (e.code === 'KeyL') ACT.like();
  else if (e.code === 'KeyS') toggleShuffle();
  else if (e.code === 'KeyR') cycleRepeat();
  else if (e.code === 'KeyT' && !Extra.isOpen()) Extra.lyrics();
  else if (e.key === '/') { e.preventDefault(); show('search'); $('#q').focus(); }
});

/* ---------- своя тема, градиенты, видеофон, стекло ---------- */
const CCOLORS = [['cBg', 'Фон'], ['cPanel', 'Панели'], ['cText', 'Текст'], ['cMuted', 'Подписи']];
const CVAR = {cBg: '--bg', cPanel: '--bg2', cText: '--text', cMuted: '--muted', solidColor: '--bg'};
const STYLE_KEYS = ['ui', 'theme', 'accent', 'coverAccent', 'gradAccent', 'gradColors', 'gradAngle', 'gradAnim', 'font', 'fontCustom', 'corners', 'density', 'npLayout',
  'coverStyle', 'glow', 'progressStyle', 'barStyle', 'bgMode', 'bgBlur', 'bgDim', 'bgFit', 'solidColor', 'cBg', 'cPanel', 'cText', 'cMuted', 'panelGlass',
  'panelOpacity', 'visualizer', 'visOpacity', 'titleScale', 'coverSize', 'customCss', 'animations'];
const cnv = document.createElement('canvas').getContext('2d');
function toHex(c) {
  cnv.fillStyle = '#000'; cnv.fillStyle = String(c || '').trim() || '#000';
  const v = cnv.fillStyle;
  if (v[0] === '#') return v;
  const m = v.match(/[\d.]+/g) || [0, 0, 0];
  return '#' + m.slice(0, 3).map(x => Math.round(+x).toString(16).padStart(2, '0')).join('');
}
function curColor(k) { return toHex(getComputedStyle(document.body).getPropertyValue(CVAR[k] || '--bg')); }
function lum(hex) { const [r, g, b] = hexRgb(toHex(hex)).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * r + .7152 * g + .0722 * b; }
function hsl(h, s, l) { const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }; return '#' + f(0) + f(8) + f(4); }
const randColor = () => hsl(Math.random() * 360, .7, .55);
function gradList() { const g = Array.isArray(S.set.gradColors) && S.set.gradColors.length >= 2 ? S.set.gradColors.slice(0, 5) : ['#7b2ff7', '#f107a3', '#ff8a3d']; return g.map(toHex); }
// при переходе на «Свою» тему берём цвета текущей, чтобы ничего не «прыгало»
function seedCustom() {
  const patch = {};
  for (const [k] of CCOLORS) if (!S.set[k]) patch[k] = S.set[k] = curColor(k);
  if (Object.keys(patch).length) api('setSettings', patch).catch(() => {});
}
function applyCustom() {
  const s = S.set, b = document.body, st = b.style, custom = s.theme === 'custom';
  for (const [k, v] of Object.entries(CVAR)) if (k !== 'solidColor') { if (custom && s[k]) st.setProperty(v, s[k]); else st.removeProperty(v); }
  if (custom && s.cBg) st.setProperty('--bg', s.cBg);
  b.classList.toggle('light-ui', custom ? lum(s.cBg || '#000') > .45 : s.theme === 'light');
  const g = gradList();
  st.setProperty('--grad', `linear-gradient(${+s.gradAngle || 0}deg, ${g.join(', ')})`);
  st.setProperty('--grad-h', `linear-gradient(90deg, ${g.join(', ')})`);
  st.setProperty('--solid', s.solidColor || 'var(--bg)');
  b.classList.toggle('grad-accent', !!s.gradAccent);
  b.classList.toggle('grad-anim', !!s.gradAnim);
  b.classList.toggle('glass', !!s.panelGlass);
  st.setProperty('--panel-op', String(clamp(+s.panelOpacity || 70, 5, 100) / 100));
  st.setProperty('--cover-size', clamp(+s.coverSize || 460, 200, 700) + 'px');
  b.dataset.bgfit = s.bgFit || 'cover';
  if (s.font === 'custom' && s.fontCustom) st.setProperty('--font', `"${String(s.fontCustom).replace(/["\\;{}<>]/g, '')}", "Segoe UI", system-ui, sans-serif`);
  else st.removeProperty('--font');
  $('#userCss').textContent = s.customCss || '';
  // видеофон
  const v = $('#bdVideo'), want = s.bgMode === 'video' && s.bgVideoUrl ? s.bgVideoUrl : '';
  if (v.dataset.src !== want) {
    v.dataset.src = want;
    if (want) { v.src = want; v.play().catch(() => {}); } else { v.pause(); v.removeAttribute('src'); v.load(); }
  }
  if (want) { if (s.eco) v.pause(); else if (v.paused) v.play().catch(() => {}); }
  // визуализатор
  $('#vis').style.opacity = String(clamp(+s.visOpacity || 45, 5, 100) / 100);
  if (s.visualizer && s.visualizer !== 'off' && !s.eco) { if (ensureGraph()) startVis(); }
}
// экранный контраст текста на акцентных кнопках
const _setAccent = setAccent;
setAccent = function (hex) { _setAccent(hex); document.documentElement.style.setProperty('--on-accent', lum(hex) > .55 ? '#141414' : '#fff'); };

/* ---------- визуализатор ---------- */
let visOn = false, visBuf = null, visPrev = null;
const vc = $('#vis'), vx = vc.getContext('2d');
function startVis() { if (visOn) return; visOn = true; requestAnimationFrame(visFrame); }
function visFrame() {
  const mode = S.set.visualizer;
  if (!mode || mode === 'off' || S.set.eco || !G || !G.an || document.body.classList.contains('mini-mode')) { visOn = false; vx.clearRect(0, 0, vc.width, vc.height); return; }
  requestAnimationFrame(visFrame);
  if (document.hidden) return;
  const dpr = Math.min(devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
  if (vc.width !== Math.round(W * dpr) || vc.height !== Math.round(H * dpr)) { vc.width = Math.round(W * dpr); vc.height = Math.round(H * dpr); }
  vx.setTransform(dpr, 0, 0, dpr, 0, 0); vx.clearRect(0, 0, W, H);
  const an = G.an, n = an.frequencyBinCount;
  if (!visBuf || visBuf.length !== n) visBuf = new Uint8Array(n);
  an.getByteFrequencyData(visBuf);
  const N = mode === 'ring' ? 96 : Math.max(24, Math.min(128, Math.floor(W / 14)));
  if (!visPrev || visPrev.length !== N) visPrev = new Float32Array(N);
  const nyq = AC.sampleRate / 2, vals = visPrev;
  for (let i = 0; i < N; i++) {
    const f0 = 35 * Math.pow(16000 / 35, i / N), f1 = 35 * Math.pow(16000 / 35, (i + 1) / N);
    let a = Math.floor(f0 / nyq * n), z = Math.max(a + 1, Math.floor(f1 / nyq * n)), m = 0;
    for (; a < z && a < n; a++) if (visBuf[a] > m) m = visBuf[a];
    const v = Math.pow(m / 255, 1.6);
    vals[i] = v > vals[i] ? v : vals[i] * .9 + v * .1;
  }
  const g = S.set.gradAccent ? gradList() : [getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#fff'];
  let fill;
  if (mode === 'ring') {
    fill = vx.createConicGradient ? vx.createConicGradient(0, W / 2, H / 2) : null;
    if (fill) { g.concat(g[0]).forEach((c, i, a) => fill.addColorStop(i / (a.length - 1), c)); } else fill = g[0];
    const R = Math.min(W, H) * .2, cxm = W / 2, cym = H / 2;
    vx.strokeStyle = fill; vx.lineCap = 'round'; vx.lineWidth = Math.max(2, R * 2 * Math.PI / N * .45);
    vx.beginPath();
    for (let i = 0; i < N; i++) {
      const ang = i / N * Math.PI * 2 - Math.PI / 2, l = 4 + vals[i % N] * R * 1.1;
      vx.moveTo(cxm + Math.cos(ang) * R, cym + Math.sin(ang) * R); vx.lineTo(cxm + Math.cos(ang) * (R + l), cym + Math.sin(ang) * (R + l));
    }
    vx.stroke();
    return;
  }
  fill = vx.createLinearGradient(0, 0, W, 0);
  if (g.length === 1) { fill.addColorStop(0, g[0]); fill.addColorStop(1, g[0]); } else g.forEach((c, i) => fill.addColorStop(i / (g.length - 1), c));
  vx.fillStyle = fill;
  const bw = W / N, gap = Math.max(1, bw * .28);
  for (let i = 0; i < N; i++) {
    const h = Math.max(2, vals[i] * H * (mode === 'mirror' ? .32 : .42));
    const x = i * bw + gap / 2, w = bw - gap;
    if (mode === 'mirror') vx.fillRect(x, H / 2 - h, w, h * 2);
    else vx.fillRect(x, H - h, w, h);
  }
}

/* ---------- готовые и свои стили ---------- */
const PRESETS = [
  {name: 'Неон', values: {theme: 'custom', cBg: '#07060d', cPanel: '#110e1d', cText: '#f4f0ff', cMuted: '#9d93c2', accent: '#c056ff', coverAccent: false, gradAccent: true, gradColors: ['#7b2ff7', '#f107a3', '#00e5ff'], gradAngle: 120, bgMode: 'gradient', gradAnim: true, bgDim: 60, visualizer: 'bars', visOpacity: 45, panelGlass: true, panelOpacity: 55, corners: 'round', font: 'segoe'}},
  {name: 'Закат', values: {theme: 'custom', cBg: '#1a0d10', cPanel: '#25131a', cText: '#fff1e8', cMuted: '#c79b8f', accent: '#ff7a45', coverAccent: false, gradAccent: true, gradColors: ['#ff512f', '#f09819', '#dd2476'], gradAngle: 160, bgMode: 'gradient', gradAnim: true, bgDim: 50, panelGlass: true, panelOpacity: 60, visualizer: 'off'}},
  {name: 'Океан', values: {theme: 'custom', cBg: '#04131c', cPanel: '#0a1f2c', cText: '#e6f7ff', cMuted: '#86a9bb', accent: '#2ec5ff', coverAccent: false, gradAccent: true, gradColors: ['#0061ff', '#00c6ff', '#00ffb3'], gradAngle: 200, bgMode: 'aurora', panelGlass: true, panelOpacity: 65, visualizer: 'mirror', visOpacity: 30}},
  {name: 'Вейпорвейв', values: {theme: 'custom', cBg: '#150a26', cPanel: '#1f1036', cText: '#ffe8fb', cMuted: '#b28fc9', accent: '#ff71ce', coverAccent: false, gradAccent: true, gradColors: ['#ff71ce', '#01cdfe', '#b967ff', '#fffb96'], gradAngle: 180, bgMode: 'gradient', gradAnim: true, bgDim: 55, panelGlass: true, panelOpacity: 50, visualizer: 'ring', visOpacity: 55, corners: 'round', font: 'trebuchet'}},
  {name: 'Матрица', values: {theme: 'custom', cBg: '#000700', cPanel: '#031203', cText: '#b6ffb6', cMuted: '#4f9a4f', accent: '#22ff55', coverAccent: false, gradAccent: false, bgMode: 'solid', solidColor: '#000700', font: 'mono', corners: 'sharp', visualizer: 'mirror', visOpacity: 30, panelGlass: false}},
  {name: 'Минимал', values: {theme: 'amoled', accent: '#ededed', coverAccent: false, gradAccent: false, bgMode: 'solid', solidColor: '#000000', panelGlass: false, corners: 'sharp', glow: false, visualizer: 'off', font: 'segoe'}},
  {name: 'Бумага', values: {theme: 'custom', cBg: '#f3ede2', cPanel: '#fbf6ec', cText: '#2b2520', cMuted: '#7d7266', accent: '#c2410c', coverAccent: false, gradAccent: false, bgMode: 'solid', solidColor: '#f3ede2', panelGlass: false, font: 'georgia', corners: 'normal', visualizer: 'off', glow: false}},
  {name: 'Обложка', values: {theme: 'warm', coverAccent: true, gradAccent: false, bgMode: 'cover', bgBlur: 40, bgDim: 55, panelGlass: true, panelOpacity: 55, glow: true, visualizer: 'off', corners: 'normal'}},
];
const THEME_BG = {warm: '#160f10', dark: '#111113', amoled: '#000', light: '#f5f0f0', midnight: '#0b0e1a', forest: '#0c1210', mocha: '#1a1411'};
function themeCard(p, kind, j) {
  const v = p.values || {}, bg = v.theme === 'custom' ? v.cBg || '#111' : THEME_BG[v.theme] || '#111';
  const g = v.gradColors && (v.gradAccent || v.bgMode === 'gradient') ? `linear-gradient(135deg,${v.gradColors.join(',')})` : `linear-gradient(135deg,${bg} 45%,${v.accent || '#888'} 160%)`;
  return `<div class="tcard" data-tcard="${kind}:${j}" title="Применить «${esc(p.name)}»"><span class="tprev" style="background:${esc(g)}"><i style="background:${esc(bg)}"></i><u style="background:${esc(v.accent || '#fff')}"></u></span><b>${esc(p.name)}</b>
    ${kind === 'user' ? `<span class="tops"><button data-texp="${j}" title="Сохранить в файл">${ICON.down}</button><button data-tdel="${j}" title="Удалить">${ICON.x}</button></span>` : ''}</div>`;
}
const pickStyle = obj => Object.fromEntries(STYLE_KEYS.filter(k => obj[k] !== undefined).map(k => [k, obj[k]]));
async function applyStyle(values) {
  const patch = pickStyle(values || {});
  if (patch.bgMode === 'image' && !S.set.bgImageUrl) patch.bgMode = 'cover';
  if (patch.bgMode === 'video' && !S.set.bgVideoUrl) patch.bgMode = 'cover';
  try { S.set = await api('setSettings', patch); } catch (e) { return toast(e.message, true); }
  applySettings(); renderNow(); if (S.view === 'settings') renderSettings(true);
}
async function themeAction(el) {
  const list = (S.set.userThemes || []).slice();
  if (el.dataset.themeOp === 'save') {
    const name = await ask('Название стиля', 'Мой стиль ' + (list.length + 1)); if (!name) return;
    list.unshift({name, values: pickStyle(S.set)}); setSetting('userThemes', list); toast(`Стиль «${name}» сохранён`); return;
  }
  if (el.dataset.themeOp === 'import') {
    try { const t = await api('importTheme'); if (!t) return; t.values = pickStyle(t.values); list.unshift(t); setSetting('userThemes', list); applyStyle(t.values); toast(`Стиль «${t.name}» добавлен`); } catch (e) { toast(e.message, true); }
    return;
  }
  if (el.dataset.texp !== undefined) { const t = list[+el.dataset.texp]; if (t) api('exportTheme', t).then(ok => ok && toast('Стиль сохранён в файл')).catch(e => toast(e.message, true)); return; }
  if (el.dataset.tdel !== undefined) { const t = list[+el.dataset.tdel]; if (t && await confirmBox('Удалить стиль?', `«${t.name}» будет удалён.`)) { list.splice(+el.dataset.tdel, 1); setSetting('userThemes', list); } return; }
  if (el.dataset.tcard) { const [kind, j] = el.dataset.tcard.split(':'); const t = (kind === 'preset' ? PRESETS : list)[+j]; if (t) { await applyStyle(t.values); toast(`Стиль «${t.name}»`); } }
}
function openCss() {
  const before = S.set.customCss || '';
  modal(`<h3>${ICON.code} Свой CSS</h3>
    <p class="muted small">Изменения видны сразу. Полезные переменные: <code>--bg --bg2 --card --text --muted --accent --grad --r --font</code>. Например: <code>#npTitle{text-transform:uppercase}</code> или <code>.track{border-radius:0}</code>.</p>
    <textarea class="field area code" id="cssIn" spellcheck="false" rows="14" placeholder="/* твои стили */">${esc(before)}</textarea>
    <div class="row"><button class="ghost" id="cssClear">Очистить</button><span class="sp"></span><button class="ghost" id="cssNo">Отмена</button><button class="btn" id="cssOk">Сохранить</button></div>`, box => {
    const ta = box.querySelector('#cssIn'); ta.focus();
    ta.oninput = () => { $('#userCss').textContent = ta.value; };
    ta.onkeydown = e => { if (e.key === 'Tab') { e.preventDefault(); const p = ta.selectionStart; ta.setRangeText('  ', p, ta.selectionEnd, 'end'); ta.oninput(); } };
    box.querySelector('#cssClear').onclick = () => { ta.value = ''; ta.oninput(); };
    box.querySelector('#cssNo').onclick = () => { $('#userCss').textContent = before; closeModal(); };
    box.querySelector('#cssOk').onclick = () => { closeModal(); setSetting('customCss', ta.value, true); toast('CSS сохранён'); };
  });
}

/* ---------- мои файлы ---------- */
const filesMeta = () => ({id: 'files', kind: 'files', title: 'Мои файлы', author: '', artwork: '', key: 'files'});
function renderFiles() {
  const q = ($('#filesFilter').value || '').toLowerCase().trim(), sort = $('#filesSort').value;
  let a = S.lib.files.slice();
  if (q) a = a.filter(t => [t.title, t.artist, t.album, t.genre, t.year].join(' ').toLowerCase().includes(q));
  const c = (x, y) => String(x || '').localeCompare(String(y || ''), 'ru', {numeric: true, sensitivity: 'base'});
  const by = {added: (x, y) => (y.added || 0) - (x.added || 0), title: (x, y) => c(x.title, y.title), artist: (x, y) => c(x.artist, y.artist) || c(x.album, y.album) || c(x.title, y.title),
    album: (x, y) => c(x.album, y.album) || c(x.title, y.title), duration: (x, y) => (y.duration || 0) - (x.duration || 0)};
  a.sort(by[sort] || by.added);
  const total = S.lib.files.reduce((s, t) => s + (t.duration || 0), 0);
  $('#filesInfo').textContent = S.lib.files.length ? `${plural(S.lib.files.length, 'трек', 'трека', 'треков')} · ${fmt(total)}` : '';
  $('#filesList').innerHTML = a.length ? list('files', a, filesMeta())
    : S.lib.files.length ? empty('Ничего не найдено') : empty('Добавь свою музыку: кнопка «Добавить файлы», папка целиком или просто перетащи файлы в окно.', ICON.file);
}
$('#filesFilter').oninput = renderFiles;
$('#filesSort').onchange = () => { localStorage.filesSort = $('#filesSort').value; renderFiles(); };
if (localStorage.filesSort) $('#filesSort').value = localStorage.filesSort;
enhanceSelects($('#view-files'));
async function addFiles(mode) {
  try {
    const p = api(mode === 'dir' ? 'pickAudioFolder' : 'pickAudioFiles');
    const t = setTimeout(() => toast('Читаю теги и обложки…'), 700);
    const r = await p; clearTimeout(t);
    if (r && r.length) addTracksToFiles(r);
    else if (r && mode === 'dir') toast('В этой папке нет аудиофайлов', true);
  } catch (e) { toast(e.message, true); }
}
function addTracksToFiles(tracks, play) {
  const byId = new Map(S.lib.files.map(t => [t.id, t])); let added = 0; const res = [];
  for (const t of tracks) {
    const old = byId.get(t.id);
    if (old) { Object.assign(old, {src: t.src, path: t.path}); res.push(old); continue; }
    S.lib.files.unshift(t); byId.set(t.id, t); res.push(t); added++;
  }
  saveLib();
  toast(added ? `Добавлено в «Мои файлы»: ${plural(added, 'трек', 'трека', 'треков')}` : 'Эти файлы уже есть в «Мои файлы»');
  if (S.view === 'files') renderFiles(); else if (!play) show('files');
  probeDurations(res.filter(t => !t.duration));
  if (play && res.length) playList(res, 0, filesMeta());
}
let probing = Promise.resolve();
function probeDurations(items) {
  if (!items.length) return;
  probing = probing.then(async () => {
    for (const t of items) {
      const d = await new Promise(res => {
        const a = new Audio(); let done = false; a.preload = 'metadata';
        const fin = v => { if (done) return; done = true; a.removeAttribute('src'); a.load(); res(v); };
        a.onloadedmetadata = () => fin(isFinite(a.duration) ? a.duration : 0); a.onerror = () => fin(0); setTimeout(() => fin(0), 8000);
        a.src = t.src;
      });
      if (d) updateTrackEverywhere(t.id, {duration: Math.round(d * 1000)}, true);
    }
    saveLib(); if (S.view === 'files') renderFiles();
  });
}
function updateTrackEverywhere(id, patch, quiet) {
  const seen = new Set();
  const fix = arr => (arr || []).forEach(t => { if (t && t.id === id && !seen.has(t)) { seen.add(t); Object.assign(t, patch); } });
  fix(S.lib.files); fix(S.lib.liked); S.lib.local.forEach(p => fix(p.tracks)); S.lib.playlists.forEach(p => fix(p.tracks));
  fix(S.queue); fix(S.orig); Object.values(S.lists).forEach(fix); if (S.cur && S.cur.id === id) fix([S.cur]);
  if (quiet) return;
  saveLib(); saveState();
  if (S.view === 'files') renderFiles();
  if (S.cur && S.cur.id === id) renderNow();
  renderQueue();
}
function editTrack(t) {
  const F = [['title', 'Название'], ['artist', 'Исполнитель'], ['album', 'Альбом'], ['genre', 'Жанр']];
  modal(`<h3>${ICON.edit} Данные трека</h3><p class="muted small">Меняется только в Sonora — сам файл не трогается.</p>
    <div class="form">${F.map(([k, l]) => `<label><span>${l}</span><input class="field" data-f="${k}" value="${esc(t[k] || '')}"></label>`).join('')}</div>
    <div class="row"><button class="ghost" id="etNo">Отмена</button><button class="btn" id="etOk">Сохранить</button></div>`, box => {
    box.querySelector('input').focus();
    const save = () => { const p = {}; box.querySelectorAll('[data-f]').forEach(i => { p[i.dataset.f] = i.value.trim(); }); if (!p.title) p.title = t.title; closeModal(); updateTrackEverywhere(t.id, p); toast('Сохранено'); };
    box.querySelector('#etOk').onclick = save; box.querySelector('#etNo').onclick = closeModal;
    box.onkeydown = e => { if (e.key === 'Enter') save(); };
  });
}
async function changeCover(t) {
  try { const url = await api('pickCover'); if (url) { updateTrackEverywhere(t.id, {artwork: url}); toast('Обложка обновлена'); } } catch (e) { toast(e.message, true); }
}
function removeFiles(ids) {
  const set = new Set(ids); S.lib.files = S.lib.files.filter(t => !set.has(t.id)); saveLib(); renderFiles();
  toast(ids.length > 1 ? `Убрано: ${ids.length}` : 'Убрано из «Мои файлы» (файл на диске остался)');
}
$('#filesAdd').onclick = () => addFiles('files');
$('#filesAddDir').onclick = () => addFiles('dir');
$('#filesPlay').onclick = () => { const a = S.lists.files || S.lib.files; if (a.length) playList(a, 0, filesMeta()); };
$('#filesShuffle').onclick = () => { const a = S.lists.files || S.lib.files; if (!a.length) return; playList(a, Math.floor(Math.random() * a.length), filesMeta()); if (!S.shuffle) toggleShuffle(); };
$('#filesClean').onclick = async () => {
  if (!S.lib.files.length) return;
  const ok = await api('filesExist', S.lib.files.map(t => t.path));
  const gone = S.lib.files.filter((t, i) => !ok[i]).map(t => t.id);
  if (!gone.length) return toast('Все файлы на месте');
  if (await confirmBox('Убрать пропавшие файлы?', `Не найдено на диске: ${plural(gone.length, 'трек', 'трека', 'треков')}. Они будут убраны из списка.`, 'Убрать')) removeFiles(gone);
};

/* ---------- перетаскивание файлов в окно ---------- */
let dragDepth = 0;
const isFileDrag = e => [...(e.dataTransfer?.types || [])].includes('Files');
const hideDrop = () => { dragDepth = 0; $('#drop').classList.add('hidden'); };
addEventListener('dragenter', e => { if (!isFileDrag(e)) return; e.preventDefault(); dragDepth++; $('#drop').classList.remove('hidden'); });
addEventListener('dragover', e => { if (!isFileDrag(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
addEventListener('dragleave', e => { if (!isFileDrag(e)) return; if (--dragDepth <= 0) hideDrop(); });
addEventListener('drop', async e => {
  if (!isFileDrag(e)) return;
  e.preventDefault(); hideDrop();
  const paths = [...e.dataTransfer.files].map(f => window.sd.pathFor(f)).filter(Boolean);
  if (!paths.length) return;
  const setBg = async p => { try { S.set = await api('setBackgroundFrom', p); applySettings(); if (S.view === 'settings') renderSettings(true); toast('Новый фон установлен'); } catch (err) { toast(err.message, true); } };
  const addAudio = async () => { try { const r = await api('addPaths', paths); r.length ? addTracksToFiles(r) : toast('Тут нет поддерживаемых аудиофайлов', true); } catch (err) { toast(err.message, true); } };
  if (paths.length === 1 && /\.(jpe?g|png|webp|gif|bmp|mkv|mov|m4v)$/i.test(paths[0])) return setBg(paths[0]);
  if (paths.length === 1 && /\.(mp4|webm)$/i.test(paths[0])) {
    return popMenu([{head: 'Что сделать с файлом?'}, {label: 'Добавить как трек', icon: ICON.note, fn: addAudio}, {label: 'Сделать видеофоном', icon: ICON.palette, fn: () => setBg(paths[0])}], e.clientX + 120, e.clientY);
  }
  addAudio();
});
window.sd.on('open-files', async paths => { try { const r = await api('addPaths', paths); if (r.length) addTracksToFiles(r, true); } catch (e) { toast(e.message, true); } });

/* ---------- лайки пользователя ---------- */
let likesN = 500, likesBusy = false;
async function importLikes(url) {
  if (likesBusy) return; likesBusy = true;
  const box = $('#importResult'), btn = $('#likesForm button');
  btn.disabled = true; btn.textContent = 'Собираю…';
  box.innerHTML = `<div class="card progress-card"><b>Собираю лайки…</b><span class="muted small">До ${likesN} последних треков. Обычно это занимает несколько секунд</span><div class="pline indet"><i></i></div></div>${skeleton(6)}`;
  try {
    const res = await api('likes', {url, limit: likesN});
    box.innerHTML = playlistPage(res, 'import');
    toast(`Готово: ${plural(res.tracks.length, 'трек', 'трека', 'треков')} из лайков`);
  } catch (err) { box.innerHTML = empty(err.message); }
  finally { likesBusy = false; btn.disabled = false; btn.textContent = 'Собрать'; }
}
$('#likesForm').onsubmit = e => { e.preventDefault(); const u = $('#likesUrl').value.trim(); if (u) importLikes(u); else $('#likesUrl').focus(); };
$('#likesN').onclick = e => {
  const b = e.target.closest('[data-n]'); if (!b) return;
  likesN = +b.dataset.n; $$('#likesN button').forEach(x => x.classList.toggle('on', x === b));
};

/* ---------- вкладки импорта ---------- */
let importTabNow = 'sc';
function importTab(tab) {
  importTabNow = tab;
  $$('#importTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $$('.imp-pane').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== tab));
  $('#importTitle').textContent = {sc: 'Импорт с SoundCloud', likes: 'Лайки пользователя', vk: 'Импорт из ВКонтакте', list: 'Импорт списком'}[tab];
  if (tab === 'vk') renderVk();
}
$('#importTabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) importTab(b.dataset.tab); };

/* ---------- ВКонтакте ---------- */
function renderVk() {
  const u = S.set.vkUser, box = $('#vkPane');
  if (!u) {
    box.innerHTML = `<div class="vk-login card"><div class="vk-ico">${ICON.vk}</div><div>
      <b>Подключи ВКонтакте</b>
      <p class="muted">Вход через официальную страницу VK — пароль не попадает в Sonora. Программа получает только ключ доступа к аудиозаписям, и он хранится на этом компьютере.</p>
      <div class="row-btns"><button class="btn" data-vk="login">Войти во ВКонтакте</button><button class="ghost" data-vk="token">У меня есть токен</button></div>
      <p class="muted small">У VK нет открытого API для музыки, поэтому способ неофициальный и иногда VK его ограничивает. Тогда поможет вкладка «Список треков» — она переносит музыку откуда угодно через поиск на SoundCloud.</p></div></div>`;
    return;
  }
  box.innerHTML = `<div class="vk-bar">${u.photo ? `<img src="${esc(u.photo)}" alt="">` : ''}<b>${esc(u.name)}</b><span class="muted small">ВКонтакте подключён</span><div class="sp"></div><button class="ghost sm" data-vk="logout">Выйти</button></div>
    <div class="row-btns"><button class="btn" data-vk="my">Мои аудиозаписи</button><button class="ghost" data-vk="playlists">Мои плейлисты и альбомы</button></div>
    <form id="vkForm" class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
      <input id="vkQ" placeholder="Поиск по музыке ВКонтакте или ссылка vk.com/…" autocomplete="off"><button>Найти</button></form>
    <p class="muted small">Подходят ссылки на плейлист, альбом, трек, а также на страницу человека или группы (если аудио открыты).</p>`;
  $('#vkForm').onsubmit = e => {
    e.preventDefault(); const q = $('#vkQ').value.trim(); if (!q) return;
    /vk\.(com|ru)\//i.test(q) || /audio_playlist|music\/(playlist|album)/.test(q) ? vkImport(q) : vkRun(api('vkSearch', q));
  };
}
$('#vkPane').addEventListener('click', e => {
  const b = e.target.closest('[data-vk]'); if (b) { e.preventDefault(); vkAction(b.dataset.vk); }
});
$('#importResult').addEventListener('click', e => {
  const c = e.target.closest('[data-vkpl]'); if (!c) return;
  const p = (S.vkPls || [])[+c.dataset.vkpl]; if (p) vkRun(api('vkPlaylist', {owner_id: p.owner_id, id: p.id, access_key: p.access_key}));
});
async function vkRun(promise) {
  const box = $('#importResult'); box.innerHTML = skeleton(8);
  try { const res = await promise; box.innerHTML = playlistPage(res, 'import'); }
  catch (err) {
    box.innerHTML = empty(err.message, ICON.vk);
    try { S.set = await api('getSettings'); } catch (e) { /* ок */ }
    if (!S.set.vkUser) renderVk();
  }
}
const vkImport = url => vkRun(api('vkResolve', url));
function refreshVk() { if (importTabNow === 'vk') renderVk(); if (S.view === 'settings') renderSettings(true); }
async function vkAction(a) {
  if (a === 'open') { show('import'); importTab('vk'); return; }
  if (a === 'login') {
    try {
      const r = await api('vkLogin');
      if (r.ok) { S.set.vkUser = r.user; toast('ВКонтакте подключён: ' + r.user.name); }
      else if (r.error) toast(r.error, true);
    } catch (e) { toast(e.message, true); }
    return refreshVk();
  }
  if (a === 'token') {
    const url = 'https://oauth.vk.com/authorize?client_id=2685278&scope=audio,offline&redirect_uri=https://oauth.vk.com/blank.html&display=page&response_type=token&revoke=1';
    modal(`<h3>${ICON.vk} Вход по токену</h3>
      <ol class="steps"><li>Нажми «Открыть страницу входа» — откроется браузер.</li><li>Войди и разреши доступ.</li><li>Скопируй <b>весь адрес</b> из адресной строки (он начинается с <code>https://oauth.vk.com/blank.html#access_token=</code>) и вставь ниже.</li></ol>
      <input class="field" id="vkTok" style="width:100%" placeholder="https://oauth.vk.com/blank.html#access_token=…">
      <div class="row"><button class="ghost" id="vkOpen">Открыть страницу входа</button><span class="sp"></span><button class="ghost" id="vkNo">Отмена</button><button class="btn" id="vkOk">Подключить</button></div>`, box => {
      box.querySelector('#vkOpen').onclick = () => api('openExternal', url);
      box.querySelector('#vkNo').onclick = closeModal;
      box.querySelector('#vkOk').onclick = async () => {
        try { const u = await api('vkSetToken', box.querySelector('#vkTok').value); S.set.vkUser = u; closeModal(); toast('ВКонтакте подключён: ' + u.name); refreshVk(); }
        catch (e) { toast(e.message, true); }
      };
    });
    return;
  }
  if (a === 'logout') { await api('vkLogout').catch(() => {}); S.set.vkUser = null; S.set.vkToken = ''; toast('Вы вышли из ВКонтакте'); return refreshVk(); }
  if (a === 'my') return vkRun(api('vkMy'));
  if (a === 'playlists') {
    const box = $('#importResult'); box.innerHTML = skeleton(4);
    try {
      const pls = S.vkPls = await api('vkPlaylists');
      box.innerHTML = pls.length ? `<div class="head-row"><h2 class="sub">Плейлисты и альбомы</h2></div><div class="grid">${pls.map((p, i) => `<button class="pcard" data-vkpl="${i}" style="animation-delay:${Math.min(i, 20) * 22}ms">
        ${p.artwork ? `<img loading="lazy" src="${esc(p.artwork)}" alt="">` : `<div class="ph">${ICON.list}</div>`}<b>${esc(p.title)}</b><span>${esc(p.author)} · ${plural(p.count, 'трек', 'трека', 'треков')}</span></button>`).join('')}</div>`
        : empty('Плейлистов нет.', ICON.vk);
    } catch (e) { box.innerHTML = empty(e.message, ICON.vk); }
  }
}

/* ---------- импорт списком: «Исполнитель — Название» → SoundCloud ---------- */
$('#listFile').onclick = () => $('#listFileInput').click();
$('#listFileInput').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const buf = new Uint8Array(await f.arrayBuffer());
  let txt = new TextDecoder('utf-8').decode(buf);
  if (txt.includes('\uFFFD')) txt = new TextDecoder('windows-1251').decode(buf); // старые .txt из Windows
  $('#listText').value = txt; $('#listName').value = f.name.replace(/\.[^.]+$/, '');
  e.target.value = '';
};
function parseList(txt) {
  const out = [], seen = new Set();
  for (let l of String(txt).split(/\r?\n/)) {
    l = l.trim();
    const inf = l.match(/^#EXTINF:[^,]*,(.+)$/i); if (inf) l = inf[1];
    else if (!l || l.startsWith('#') || /^[a-z]:\\|^\/|^https?:/i.test(l)) continue;
    l = l.replace(/^\s*\d{1,4}\s*[.)\-:]\s+/, '').replace(/\s+\d{1,2}:\d{2}(:\d{2})?\s*$/, '').replace(/\t|;|\s\|\s/g, ' — ').replace(/^"|"$/g, '').trim();
    if (l.length < 2) continue;
    const k = l.toLowerCase(); if (seen.has(k)) continue; seen.add(k);
    out.push(l); if (out.length >= 1500) break;
  }
  return out;
}
const STOP = new Set(['feat', 'ft', 'featuring', 'official', 'video', 'audio', 'lyrics', 'music', 'clip', 'remastered', 'remaster', 'hd', 'hq', 'the', 'и', 'prod']);
const toks = s => String(s).toLowerCase().replace(/ё/g, 'е').replace(/[([{].*?[)\]}]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter(w => w && !STOP.has(w));
function bestMatch(line, items) {
  const want = toks(line); if (!want.length) return null;
  const parts = line.split(/\s[-–—]\s/), wantTitle = toks(parts[1] || parts[0]);
  let best = null, bs = 0;
  for (const t of items) {
    if (t.streamable === false) continue;
    const have = new Set(toks(t.artist + ' ' + t.title));
    let hit = 0; for (const w of want) if (have.has(w)) hit++;
    let sc = hit / want.length;
    const th = new Set(toks(t.title)); let tt = 0; for (const w of wantTitle) if (th.has(w)) tt++;
    sc += wantTitle.length ? tt / wantTitle.length * .3 : 0;
    if (t.snippet) sc -= .25;
    if (sc > bs) { bs = sc; best = t; }
  }
  return bs >= .5 ? best : null;
}
let listJob = null;
$('#listGo').onclick = async () => {
  if (listJob) { listJob.stop = true; return; }
  const lines = parseList($('#listText').value);
  if (!lines.length) return toast('Список пуст — вставь строки «Исполнитель — Название»', true);
  const name = $('#listName').value.trim() || 'Импорт из списка';
  const job = listJob = {stop: false}, found = new Array(lines.length).fill(null);
  let done = 0, next = 0;
  const box = $('#importResult'), btn = $('#listGo'); btn.textContent = 'Остановить';
  const draw = () => { box.innerHTML = `<div class="card progress-card"><b>Ищу треки на SoundCloud… ${done} из ${lines.length}</b><span class="muted">Найдено: ${found.filter(Boolean).length}</span><div class="pline"><i style="width:${done / lines.length * 100}%"></i></div></div>`; };
  draw();
  const worker = async () => {
    while (!job.stop && next < lines.length) {
      const i = next++;
      for (let attempt = 0; attempt < 2; attempt++) {
        try { const r = await api('search', {type: 'tracks', q: lines[i], offset: 0}); found[i] = bestMatch(lines[i], r.items || []); break; }
        catch (e) { if (attempt) break; await new Promise(r => setTimeout(r, 2500)); }
      }
      done++; if (done % 2 === 0 || done === lines.length) draw();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  listJob = null; btn.textContent = 'Найти и создать плейлист';
  const ids = new Set(), tracks = found.filter(t => t && !ids.has(t.id) && ids.add(t.id));
  const missed = lines.filter((l, i) => !found[i] && i < next);
  if (!tracks.length) { box.innerHTML = empty('Ничего не нашлось. Проверь формат: «Исполнитель — Название» в каждой строке.'); return; }
  const pl = {id: 'l' + Date.now().toString(36), title: name, tracks, created: Date.now()};
  S.lib.local.unshift(pl); saveLib();
  box.innerHTML = playlistPage({...pl, kind: 'local', author: ''}, 'import') + (missed.length ? `<details class="missed card"><summary>Не найдено: ${missed.length}</summary><div>${missed.map(esc).join('<br>')}</div></details>` : '');
  toast(`Плейлист «${name}»: найдено ${tracks.length} из ${lines.length}${job.stop ? ' (остановлено)' : ''}`);
};

/* ---------- старт ---------- */
// ИСПРАВЛЕНО: аккаунт запускается сразу после чтения настроек и не ждёт загрузки библиотеки/очереди.
// Раньше Social.boot() вызывался в самом конце init(), и любая ошибка выше оставляла аккаунт незагруженным.
function bootSocial(tries = 0) {
  if (window.Social) { Social.boot().catch(e => console.error('[Sonora] Social.boot', e)); return; }
  if (tries < 100) setTimeout(() => bootSocial(tries + 1), 30);
}
(async function init() {
  try { S.set = await api('getSettings'); } catch (e) { S.set = {}; }
  bootSocial();
  try { await initRest(); } catch (e) { console.error('[Sonora] init', e); toast('Ошибка при запуске: ' + e.message, true); }
})();
async function initRest() {
  api('discordStatus').then(d => { S.discord = d; }).catch(() => {});
  applySettings();
  setVolume(S.set.volume ?? .8, false);
  if (S.set.eqOn || S.set.mono) ensureGraph();
  await loadLib();
  renderRecent();
  $('#results').innerHTML = empty('Найди трек, артиста или вставь ссылку на SoundCloud.');
  $('#importResult').innerHTML = empty('Плейлист появится здесь. Сохрани его в библиотеку — и он останется в боковом меню.');
  if (S.set.resume) {
    try {
      const st = await api('getState');
      if (st && st.queue && st.queue.length) {
        S.queue = st.queue; S.orig = st.queue.slice(); S.idx = clamp(st.idx || 0, 0, st.queue.length - 1);
        S.source = st.source || null; S.shuffle = !!st.shuffle; S.repeat = st.repeat || 'off'; S.pendingPos = st.pos || 0;
        S.cur = S.queue[S.idx]; renderNow();
        const d = (S.cur.duration || 0) / 1000;
        if (d) { const p = clamp(S.pendingPos / 1000 / d, 0, 1); BARS.forEach(([, f]) => $(f).style.width = p * 100 + '%'); $('#pbarKnob').style.left = p * 100 + '%'; $('#npCur').textContent = $('#bCur').textContent = fmt(S.pendingPos); }
        if (S.set.autoPlayOnStart) { load(S.pendingPos, true); S.pendingPos = 0; }
      }
    } catch (e) { /* начнём с чистого листа */ }
  }
  syncModes(); syncPlayState();
  show(S.set.startView || 'now');
  renderDownloads();
  try { const f = await api('pendingFiles'); if (f.length) { addTracksToFiles(f, true); } } catch (e) { /* нет файлов */ }
}
