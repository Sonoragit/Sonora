'use strict';
/* Sonora — режим «только обложка», текст песни с подсветкой строк и меню скачивания */
const Extra = (() => {
  const I = {
    fs: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    unfs: '<svg viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
    lyr: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 11h10M4 16h7"/><circle cx="17.5" cy="16.5" r="2.5"/><path d="M20 16.5V9"/></svg>',
    prev: '<svg viewBox="0 0 24 24" class="fill"><path d="M6 5h2.5v14H6zM20 5v14L9.5 12z"/></svg>',
    next: '<svg viewBox="0 0 24 24" class="fill"><path d="M15.5 5H18v14h-2.5zM4 5v14l10.5-7z"/></svg>',
    vol: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9z"/><path class="w1" d="M16 9.5a3.5 3.5 0 0 1 0 5"/><path class="w2" d="M18.5 7a7 7 0 0 1 0 10"/></svg>',
    img: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    mp3: '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  };

  /* ---------- меню «Скачать» ---------- */
  const title = t => (t.artist ? t.artist + ' — ' : '') + (t.title || '');
  async function saveAudio(t) {
    try { await api('saveTrack', t); toast(t.source === 'local' ? 'Сохраняю копию файла…' : 'Скачиваю трек — прогресс во вкладке «Загрузки»'); }
    catch (e) { toast(e.message, true); }
  }
  async function saveCover(t) {
    try { await api('saveCover', t); toast('Сохраняю обложку…'); } catch (e) { toast(e.message, true); }
  }
  function dlMenu(t, x, y) {
    if (!t) return toast('Сначала включи трек');
    popMenu([
      {head: 'Скачать'},
      {label: t.source === 'local' ? 'Сохранить копию файла' : 'Трек в MP3', icon: I.mp3, hint: t.source === 'local' ? '' : 'с тегами', fn: () => saveAudio(t)},
      ...(t.downloadable && t.source !== 'local' && t.source !== 'vk' ? [{label: 'Оригинал от автора', icon: ICON.down, hint: 'FREE DL', fn: () => api('download', {id: t.id, title: title(t)}).then(() => toast('Загрузка началась'), e => toast(e.message, true))}] : []),
      {label: 'Обложку', icon: I.img, disabled: !t.artwork, hint: t.artwork ? '' : 'нет', fn: () => saveCover(t)},
      '-',
      {label: 'Скопировать название', icon: I.copy, fn: () => api('copy', title(t)).then(() => toast('Скопировано: ' + title(t)))},
    ], x, y);
  }

  /* ---------- режим «только обложка» ---------- */
  const el = document.createElement('div');
  el.id = 'imm'; el.className = 'imm hidden';
  el.innerHTML = `
    <div class="imm-bg"><img id="immBg" alt=""></div>
    <div class="imm-top">
      <div class="imm-drag"></div>
      <button class="imm-ib" id="immLyrBtn" title="Текст песни (T)">${I.lyr}</button>
      <button class="imm-ib" id="immFs" title="Во весь экран (F)">${I.fs}</button>
      <button class="imm-ib" id="immClose" title="Свернуть (Esc)">${ICON.x}</button>
    </div>
    <div class="imm-stage">
      <div class="imm-left">
        <div class="imm-art-row">
          <div class="imm-art" id="immArtBox"><img id="immArt" alt=""><div class="imm-ph">${ICON.note}</div></div>
          <div class="imm-vol" id="immVol" title="Громкость — колёсико мыши тоже работает">
            <b id="immVolVal">80</b>
            <div class="imm-vtrack" id="immVTrack"><i id="immVFill"></i></div>
            <button class="imm-ib sm" id="immMute" title="Без звука (M)">${I.vol}</button>
          </div>
        </div>
      </div>
      <div class="imm-lyr hidden" id="immLyr"></div>
    </div>
    <div class="imm-bottom">
      <div class="imm-meta"><b id="immTitle"></b><span id="immArtist"></span></div>
      <div class="imm-prog">
        <span id="immCur">0:00</span>
        <div class="imm-bar" id="immBar"><i id="immFill"></i><em id="immKnob"></em><small id="immTip"></small></div>
        <span id="immDur">0:00</span>
      </div>
      <div class="imm-ctrl">
        <button class="imm-ib" id="immLike" title="В избранное (L)">${ICON.heart}</button>
        <button class="imm-ib" data-p="prev" title="Предыдущий">${I.prev}</button>
        <button class="imm-play" id="immPlay" title="Играть / пауза (пробел)">${ICON.play}</button>
        <button class="imm-ib" data-p="next" title="Следующий">${I.next}</button>
        <button class="imm-ib" id="immDl" title="Скачать">${ICON.down}</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  const q = s => el.querySelector(s);
  let open = false, raf = 0, idleT = 0, curKey = '', lastPlay = null;

  function bigArt(u) {
    if (/sndcdn\.com/.test(u || '')) return u.replace(/-(t\d+x\d+|large|crop)\./, '-t500x500.').replace('-t500x500.', '-original.');
    return u || '';
  }
  function setArt(t) {
    const u = t?.artwork || '';
    q('#immBg').src = u; q('#immArt').src = u;
    q('#immArtBox').classList.toggle('has', !!u);
    const big = bigArt(u);
    if (big && big !== u) { const im = new Image(); im.onload = () => { if (S.cur && S.cur.artwork === u && im.naturalWidth >= 500) q('#immArt').src = big; }; im.src = big; }
  }
  function syncTrack() {
    const t = S.cur;
    const key = t ? t.id + '|' + (t.artwork || '') : '';
    if (key === curKey) return;
    curKey = key;
    setArt(t);
    q('#immTitle').textContent = t ? t.title : 'Ничего не играет';
    q('#immArtist').textContent = t ? t.artist : '';
    q('#immLike').classList.toggle('on', !!t && liked(t.id));
    if (Lyr.on && !Lyr.isFor(t)) { Lyr.manual = false; Lyr.load(); }
  }
  function tick() {
    if (!open) return;
    syncTrack();
    const d = isFinite(audio.duration) && audio.duration ? audio.duration : (S.cur?.duration || 0) / 1000;
    const c = audio.currentTime || 0, p = d ? Math.min(1, c / d) : 0;
    if (!q('#immBar').classList.contains('drag')) { q('#immFill').style.width = p * 100 + '%'; q('#immKnob').style.left = p * 100 + '%'; }
    q('#immCur').textContent = fmt(c * 1000); q('#immDur').textContent = fmt(d * 1000);
    const playing = !audio.paused;
    if (playing !== lastPlay) { lastPlay = playing; q('#immPlay').innerHTML = playing ? ICON.pause : ICON.play; el.classList.toggle('paused', !playing); }
    const v = S.muted ? 0 : S.vol;
    q('#immVFill').style.height = v * 100 + '%'; q('#immVolVal').textContent = Math.round(v * 100);
    q('#immMute').classList.toggle('off', v === 0); q('#immMute').classList.toggle('lo', v > 0 && v < .5);
    q('#immLike').classList.toggle('on', !!S.cur && liked(S.cur.id));
    Lyr.tick(c * 1000);
    raf = requestAnimationFrame(tick);
  }

  function wake() {
    el.classList.remove('idle');
    clearTimeout(idleT);
    idleT = setTimeout(() => { if (open && !el.querySelector('.imm-bottom:hover, .imm-top:hover, .imm-vol:hover') && !q('#immBar').classList.contains('drag')) el.classList.add('idle'); }, 2600);
  }
  function show(withLyrics) {
    if (!S.cur) return toast('Сначала включи трек');
    if (!open) {
      open = true; curKey = ''; lastPlay = null;
      if (withLyrics === undefined) { Lyr.on = false; Lyr.paint(false); }
      el.classList.remove('hidden'); document.body.classList.add('imm-on');
      requestAnimationFrame(() => el.classList.add('in'));
      raf = requestAnimationFrame(tick);
      hidePop();
    }
    if (withLyrics !== undefined) Lyr.toggle(!!withLyrics);
    wake();
  }
  function hide() {
    if (!open) return;
    open = false; cancelAnimationFrame(raf); clearTimeout(idleT);
    el.classList.remove('in', 'idle'); document.body.classList.remove('imm-on');
    setTimeout(() => { if (!open) el.classList.add('hidden'); }, 260);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    window.sd.win('unfull');
  }
  function toggleFs() {
    window.sd.win('full');
    setTimeout(() => { q('#immFs').innerHTML = window.innerHeight >= screen.height - 2 ? I.unfs : I.fs; }, 400);
  }
  addEventListener('resize', () => { if (open) q('#immFs').innerHTML = window.innerHeight >= screen.height - 2 ? I.unfs : I.fs; });

  el.addEventListener('mousemove', wake);
  el.addEventListener('wheel', wake, {passive: true});
  q('#immClose').onclick = hide;
  q('#immFs').onclick = toggleFs;
  q('#immLyrBtn').onclick = () => Lyr.toggle();
  q('#immPlay').onclick = () => togglePlay();
  q('#immLike').onclick = () => ACT.like();
  q('#immMute').onclick = () => toggleMute();
  q('#immDl').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); dlMenu(S.cur, r.right + 110, r.top - 150); };
  q('#immArtBox').onclick = () => togglePlay();
  q('#immArtBox').ondblclick = e => { e.preventDefault(); hide(); };

  // перемотка
  const bar = q('#immBar');
  const at = e => { const r = bar.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1); };
  const durNow = () => isFinite(audio.duration) && audio.duration ? audio.duration : (S.cur?.duration || 0) / 1000;
  bar.addEventListener('pointerdown', e => {
    bar.setPointerCapture(e.pointerId); bar.classList.add('drag');
    const move = ev => { const p = at(ev); q('#immFill').style.width = p * 100 + '%'; q('#immKnob').style.left = p * 100 + '%'; bar._p = p * durNow(); };
    const up = () => { bar.classList.remove('drag'); bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); seekTo(bar._p); };
    move(e); bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', up);
  });
  bar.addEventListener('mousemove', e => { const p = at(e), tip = q('#immTip'); tip.style.left = p * 100 + '%'; tip.textContent = fmt(p * durNow() * 1000); });

  // громкость — вертикальная полоса рядом с обложкой
  const vt = q('#immVTrack');
  const vAt = e => { const r = vt.getBoundingClientRect(); return clamp(1 - (e.clientY - r.top) / r.height, 0, 1); };
  vt.addEventListener('pointerdown', e => {
    vt.setPointerCapture(e.pointerId); vt.classList.add('drag');
    const move = ev => setVolume(Math.round(vAt(ev) * 100) / 100);
    const up = () => { vt.classList.remove('drag'); vt.removeEventListener('pointermove', move); vt.removeEventListener('pointerup', up); };
    move(e); vt.addEventListener('pointermove', move); vt.addEventListener('pointerup', up);
  });
  q('#immVol').addEventListener('wheel', e => { e.preventDefault(); setVolume(S.vol + (e.deltaY < 0 ? 1 : -1) * (S.set.volumeStep || 5) / 100); }, {passive: false});

  addEventListener('keydown', e => {
    if (!open || e.target.matches('input:not([type=range]),textarea')) return;
    if (e.key === 'Escape') {
      if (!$('#modal').classList.contains('hidden') || !pop.classList.contains('hidden')) return;
      e.stopImmediatePropagation(); hide(); return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyF' || e.code === 'F11') { e.preventDefault(); toggleFs(); }
    else if (e.code === 'KeyT') { e.preventDefault(); Lyr.toggle(); }
    wake();
  }, true);

  /* ---------- текст песни ---------- */
  const Lyr = {
    on: false, data: null, key: '', loading: false, idx: -2, userScroll: 0, offset: 0,
    box: q('#immLyr'),
    vis: false, off: false, manual: false, tid: '',
    paint(v) {
      this.vis = v;
      el.classList.toggle('with-lyr', v);
      this.box.classList.toggle('hidden', !v);
      q('#immLyrBtn').classList.toggle('on', v);
    },
    isFor(t) { return this.tid === this.keyOf(t) && !!(this.data || this.loading); },
    // кнопка «Текст» / клавиша T — панель открыта, даже если текста нет (там ручной поиск)
    toggle(v) {
      this.on = this.manual = v === undefined ? !this.vis : v;
      this.off = !this.on;
      this.paint(this.on);
      if (this.on && !this.isFor(S.cur)) this.load();
    },
    // клик по обложке — ищем тихо и показываем панель, только если нашёлся точный текст
    auto() {
      if (this.off || this.vis) return;
      this.on = true; this.manual = false;
      if (this.isFor(S.cur)) { if (this.data) this.paint(true); } else this.load();
    },
    keyOf(t) { return t ? t.id + '|' + t.title + '|' + t.artist : ''; },
    async load(query) {
      const t = S.cur;
      const key = this.keyOf(t) + (query ? '|q:' + query : '');
      if (!t) { this.box.innerHTML = ''; return; }
      if (key === this.key && (this.data || this.loading)) return;
      this.key = key; this.tid = this.keyOf(t); this.data = null; this.idx = -2; this.loading = true;
      this.box.innerHTML = `<div class="lyr-msg"><div class="lyr-spin"></div>Ищу текст песни…</div>`;
      let res = null, err = '';
      try { res = await api('lyrics', {track: t, q: query || ''}); } catch (e) { err = e.message; }
      if (this.key !== key) return;
      this.loading = false; this.data = res;
      if (!this.on) return this.render(t, err);
      this.paint(!!res || this.manual || !!query);
      this.render(t, err);
    },
    render(t, err) {
      const d = this.data;
      const searchBox = (msg) => `<div class="lyr-msg">${msg}
        <form class="lyr-find" id="lyrFind"><input class="field" id="lyrQ" placeholder="Исполнитель и название" value="${esc((t.artist ? t.artist + ' ' : '') + t.title)}"><button class="btn" type="submit">${I.search}Найти</button></form></div>`;
      if (!d) {
        this.box.innerHTML = searchBox(err ? esc(err) : 'Точного текста для этого трека нет.<br><small>Можно поискать вручную — например, убрать лишнее из названия.</small>');
      } else if (d.synced && d.synced.length) {
        this.box.innerHTML = `<div class="lyr-lines" id="lyrLines"><div class="lyr-pad"></div>${d.synced.map((x, i) => `<p data-i="${i}" data-t="${x.t}">${x.l ? esc(x.l) : '<span class="lyr-note">♪</span>'}</p>`).join('')}<div class="lyr-pad"></div></div>
          <div class="lyr-foot"><span>Текст: ${esc(d.source)}${d.artist ? ' · ' + esc(d.artist) + ' — ' + esc(d.title) : ''}</span>
          <span class="lyr-sync"><button data-off="-500" title="Текст раньше">−0.5с</button><em id="lyrOff">0.0с</em><button data-off="500" title="Текст позже">+0.5с</button></span>
          <button class="lyr-link" data-lyr="other">Не тот текст?</button></div>`;
      } else {
        this.box.innerHTML = `<div class="lyr-lines plain" id="lyrLines"><div class="lyr-hint">Тайминги для этой песни не нашлись — показываю текст целиком</div>${esc(d.plain).replace(/\n/g, '<br>')}</div>
          <div class="lyr-foot"><span>Текст: ${esc(d.source)}${d.artist ? ' · ' + esc(d.artist) + ' — ' + esc(d.title) : ''}</span>
          ${d.url ? `<button class="lyr-link" data-lyr="open">Открыть на Genius</button>` : ''}<button class="lyr-link" data-lyr="other">Не тот текст?</button></div>`;
      }
      const lines = this.box.querySelector('#lyrLines');
      if (lines) lines.addEventListener('wheel', () => { this.userScroll = Date.now(); }, {passive: true});
      this.tick((audio.currentTime || 0) * 1000, true);
    },
    tick(ms, force) {
      const d = this.data;
      if (!this.on || !d || !d.synced || !d.synced.length) return;
      const now = ms + 250 - this.offset;
      let i = -1;
      for (let k = 0; k < d.synced.length; k++) { if (d.synced[k].t <= now) i = k; else break; }
      if (i === this.idx && !force) return;
      const lines = this.box.querySelector('#lyrLines'); if (!lines) return;
      const ps = lines.querySelectorAll('p');
      ps.forEach((p, k) => { p.classList.toggle('on', k === i); p.classList.toggle('past', k < i); });
      this.idx = i;
      if (Date.now() - this.userScroll < 4000) return;
      const p = ps[Math.max(0, i)];
      if (p) lines.scrollTo({top: p.offsetTop - lines.clientHeight / 2 + p.offsetHeight / 2, behavior: force ? 'auto' : 'smooth'});
    },
  };
  Lyr.box.addEventListener('click', e => {
    const p = e.target.closest('p[data-t]');
    if (p) { seekTo(Math.max(0, (+p.dataset.t + Lyr.offset) / 1000)); Lyr.userScroll = 0; return; }
    const o = e.target.closest('[data-off]');
    if (o) { Lyr.offset += +o.dataset.off; Lyr.box.querySelector('#lyrOff').textContent = (Lyr.offset > 0 ? '+' : '') + (Lyr.offset / 1000).toFixed(1) + 'с'; Lyr.tick((audio.currentTime || 0) * 1000, true); return; }
    const b = e.target.closest('[data-lyr]');
    if (b && b.dataset.lyr === 'open' && Lyr.data?.url) api('openExternal', Lyr.data.url);
    if (b && b.dataset.lyr === 'other' && S.cur) { Lyr.data = null; Lyr.render(S.cur, ''); Lyr.box.querySelector('#lyrQ')?.select(); }
  });
  Lyr.box.addEventListener('submit', e => {
    e.preventDefault();
    const v = Lyr.box.querySelector('#lyrQ')?.value.trim();
    if (v) { Lyr.key = ''; Lyr.load(v); }
  });
  // после смены трека сдвиг таймингов сбрасываем
  let lastId = null;
  setInterval(() => { const id = S.cur?.id; if (id !== lastId) { lastId = id; Lyr.offset = 0; } }, 1000);

  $('.np-cover').addEventListener('click', e => { if (!e.target.closest('button') && S.cur) { show(); Lyr.auto(); } });

  return {show, hide, dlMenu, saveAudio, saveCover, isOpen: () => open, lyrics: () => show(true)};
})();
