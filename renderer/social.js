'use strict';
/* Sonora — аккаунт, профиль, друзья и «Слушать вместе».
 * Все запросы к серверу идут через основной процесс (api('net', …)), события приходят по каналу 'social'.
 * Пользуется общими функциями из app.js: S, api, $, $$, esc, fmt, plural, toast, modal, closeModal, popMenu, load, play, seekTo. */
(function () {
  const A = {
    info: null, me: null, conn: 'off', offset: 0,
    friends: {friends: [], incoming: [], outgoing: []},
    room: null, unread: 0,
    tab: 'friends', search: [], q: '',
    profileId: null, profile: null,
    authMode: 'login',
  };
  const net = (m, p, b) => api('net', {m, p, b});
  const serverNow = () => Date.now() + A.offset;
  const logged = () => !!(A.info && A.info.loggedIn && A.me);

  /* ---------- мелочи ---------- */
  const SVG = {
    crown: '<svg viewBox="0 0 24 24"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    send: '<svg viewBox="0 0 24 24"><path d="M4 12 20 4l-6 16-3-7z"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
    users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/></svg>',
    head: '<svg viewBox="0 0 24 24"><path d="M3 14v-2a9 9 0 0 1 18 0v2"/><rect x="2.5" y="14" width="4.5" height="6.5" rx="1.8"/><rect x="17" y="14" width="4.5" height="6.5" rx="1.8"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>',
    out: '<svg viewBox="0 0 24 24"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/></svg>',
    play: '<svg viewBox="0 0 24 24" class="fill"><path d="M7 4.5v15l13-7.5z"/></svg>',
    sync: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4"/></svg>',
    cam: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
    more: '<svg viewBox="0 0 24 24" class="fill"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>',
    heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/></svg>',
  };
  const COLORS = ['#d9694f', '#e5484d', '#ff5c8a', '#f5a524', '#30a46c', '#12a594', '#3e9bff', '#6e56cf', '#d6409f', '#8d8d8d'];
  const color = u => (u && u.color) || '#d9694f';
  const initials = u => esc(((u && (u.name || u.login)) || '?').trim().charAt(0).toUpperCase());
  const av = (u, cls = '') => `<span class="sav ${cls}" style="--c:${esc(color(u))}">${u && u.avatar ? `<img src="${esc(u.avatar)}" alt="">` : initials(u)}${u && 'online' in u && cls.includes('dot') ? `<i class="${u.online ? 'on' : ''}"></i>` : ''}</span>`;
  const safeArt = a => /^https:\/\//i.test(a || '') ? a : '';
  function ago(ms) {
    if (!ms) return 'давно';
    const m = Math.round((Date.now() - ms) / 60000);
    if (m < 1) return 'только что';
    if (m < 60) return plural(m, 'минуту', 'минуты', 'минут') + ' назад';
    const h = Math.round(m / 60); if (h < 24) return plural(h, 'час', 'часа', 'часов') + ' назад';
    const d = Math.round(h / 24); if (d < 30) return plural(d, 'день', 'дня', 'дней') + ' назад';
    return new Date(ms).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long', year: 'numeric'});
  }
  function statusLine(u) {
    if (u.status && u.status.track) return `<span class="st play">${u.status.playing ? '<span class="eqbars"><i></i><i></i><i></i></span>' : '❚❚'} ${esc(u.status.track.artist)} — ${esc(u.status.track.title)}</span>`;
    if (u.online) return '<span class="st on">В сети</span>';
    return `<span class="st">Был(а) ${esc(ago(u.lastSeen))}</span>`;
  }
  // сжатая копия трека — для комнаты и статуса (без волны и локальных путей)
  function strip(t) {
    if (!t) return null;
    const o = {};
    for (const k of ['id', 'title', 'artist', 'url', 'artistUrl', 'source', 'vkId', 'genre', 'album', 'duration', 'plays', 'likes', 'snippet', 'downloadable', 'streamable']) if (t[k] != null) o[k] = t[k];
    o.artwork = safeArt(t.artwork);
    return o;
  }
  const syncable = t => t && t.source !== 'local';
  const sig = q => q.filter(syncable).map(t => t.id).join('|');

  /* ---------- картинки: обрезка и сжатие перед отправкой ---------- */
  function readFile(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); }); }
  async function prepImage(file, w, h, rawMax) {
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) throw new Error('Нужна картинка PNG, JPG, WEBP или GIF');
    if (file.type === 'image/gif' && file.size <= rawMax) return readFile(file); // анимированный GIF оставляем как есть
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      const sw = w / k, sh = h / k;
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, w, h);
      return c.toDataURL('image/jpeg', .87);
    } finally { URL.revokeObjectURL(url); }
  }
  function pickFile() {
    return new Promise(res => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/png,image/jpeg,image/webp,image/gif';
      i.onchange = () => res(i.files[0] || null); i.click();
    });
  }

  /* ---------- сеть: события сервера ---------- */
  function onEvent({ev, data}) {
    if (data && data.now) A.offset = A.offset ? A.offset * .7 + (data.now - Date.now()) * .3 : data.now - Date.now();
    switch (ev) {
      case '_conn': A.conn = data.state; renderChip(); if (S.view === 'settings') refreshInfo(true); break;
      case 'hello': A.me = data.me; renderChip(); loadFriends(); loadRoom(); break;
      case 'logout': A.me = null; A.room = null; A.info && (A.info.loggedIn = false); renderAll(); toast(data.reason || 'Ты вышел из аккаунта', true); showAuth(); break;
      case 'friends':
        if (data.type === 'request') toast(`${data.from.name} хочет добавить тебя в друзья`);
        if (data.type === 'accepted') toast(`${data.from.name} теперь твой друг`);
        loadFriends(); refreshMe();
        break;
      case 'presence': {
        if (!data.user) { loadFriends(); break; }
        const list = A.friends.friends, i = list.findIndex(f => f.id === data.id);
        if (i >= 0) list[i] = data.user; else loadFriends();
        if (S.view === 'friends') renderFriends();
        if (S.view === 'room' && !A.room) renderRoom();
        if (S.view === 'profile' && A.profile && A.profile.id === data.id) Object.assign(A.profile, data.user) && renderProfile();
        break;
      }
      case 'invite': showInvite(data); break;
      case 'room': setRoom(data.room); break;
      case 'roomState': if (A.room && A.room.id === data.roomId) onRoomState(data.state); break;
      case 'chat':
        if (!A.room || A.room.id !== data.roomId) break;
        A.room.chat = (A.room.chat || []).concat(data.msg).slice(-120);
        if (S.view === 'room') appendChat(data.msg); else if (!data.msg.sys && data.msg.uid !== A.me?.id) { A.unread++; renderBadges(); }
        break;
      case 'kicked': if (A.room && A.room.id === data.roomId) { A.room = null; R.lastRev = 0; renderAll(); toast('Хозяин удалил тебя из комнаты', true); } break;
    }
  }

  // ИСПРАВЛЕНО: раньше при ошибке тихо сдавались — A.info оставался null, и вошедший пользователь
  // выглядел как гость (показывался экран входа). Теперь повторяем несколько раз.
  async function refreshInfo(rerender, tries = 6) {
    for (let n = 0; n < tries; n++) {
      try {
        const prev = JSON.stringify(A.info);
        A.info = await api('accInfo'); A.conn = A.info.conn;
        if (A.info.loggedIn && !A.me) A.me = A.info.user;
        if (!A.info.loggedIn) A.me = null;
        renderChip();
        if (rerender && S.view === 'settings' && prev !== JSON.stringify(A.info)) renderSettings(true);
        return true;
      } catch (e) {
        console.warn('[Sonora] accInfo:', e && e.message);
        if (n < tries - 1) await new Promise(r => setTimeout(r, 700));
      }
    }
    return false;
  }
  async function refreshMe() { if (!logged()) return; try { A.me = await net('GET', '/me'); renderChip(); renderBadges(); } catch (e) { /* сеть */ } }
  async function loadFriends() {
    if (!logged()) return;
    try { A.friends = await net('GET', '/friends'); } catch (e) { return; }
    renderBadges();
    if (S.view === 'friends') renderFriends();
    if (S.view === 'room') renderRoom();
  }
  async function loadRoom() {
    if (!logged()) return;
    try { const r = await net('GET', '/rooms/current'); setRoom(r, true); } catch (e) { /* сеть */ }
  }

  /* ---------- заголовок окна: аккаунт и комната ---------- */
  function renderChip() {
    const chip = $('#accChip'); if (!chip) return;
    const me = logged() ? A.me : null;
    $('#accAv').innerHTML = me ? av(me) : SVG.user;
    $('#accName').textContent = me ? me.name : 'Войти';
    chip.classList.toggle('guest', !me);
    $('#accDot').className = 'dot ' + (me ? (A.conn === 'on' ? 'on' : 'wait') : '');
    $('#accDot').title = A.conn === 'on' ? 'Подключено к серверу' : 'Подключаюсь к серверу…';
    const pill = $('#roomPill');
    pill.classList.toggle('hidden', !A.room);
    if (A.room) pill.querySelector('span').textContent = `${A.room.name} · ${A.room.members.length}`;
  }
  function renderBadges() {
    const n = (A.friends.incoming || []).length;
    $('#frBadge').textContent = n || ''; $('#frBadge').classList.toggle('on', !!n);
    $('#roomBadge').textContent = A.unread || (A.room ? '●' : '');
    $('#roomBadge').classList.toggle('on', !!(A.unread || A.room));
    $('#roomBadge').classList.toggle('live', !!A.room && !A.unread);
  }
  function renderAll() {
    renderChip(); renderBadges();
    if (S.view === 'friends') renderFriends();
    if (S.view === 'room') renderRoom();
    if (S.view === 'profile') renderProfile();
    if (S.view === 'settings') renderSettings(true);
  }
  async function accMenu(e) {
    const chip = e.currentTarget || $('#accChip');
    // ИСПРАВЛЕНО: если данные аккаунта ещё не загружены — догружаем, а не считаем пользователя гостем
    if (!A.info) await refreshInfo(false, 3);
    if (!logged()) {
      // ИСПРАВЛЕНО: если экран входа уже открыт, повторный клик раньше «ничего не делал» — теперь закрывает его
      if (document.body.classList.contains('auth-open')) { hideAuth(); return; }
      return showAuth();
    }
    hidePop();
    const r = chip.getBoundingClientRect();
    popMenu([
      {head: `${A.me.name} · @${A.me.login}`},
      {label: 'Мой профиль', icon: SVG.user, fn: () => openProfile(A.me.id)},
      {label: 'Друзья', icon: SVG.users, hint: (A.friends.incoming || []).length ? `${A.friends.incoming.length} новых` : '', fn: () => show('friends')},
      {label: A.room ? 'Моя комната' : 'Слушать вместе', icon: SVG.head, fn: () => show('room')},
      '-',
      {label: 'Настройки аккаунта', icon: SVG.gear, fn: () => { show('settings'); setTimeout(() => $('#settingsBody .acc-set')?.scrollIntoView({block: 'start', behavior: 'smooth'}), 60); }},
      {label: 'Выйти', icon: SVG.out, fn: logout},
    ], r.right, r.bottom + 6);
  }
  async function logout() {
    if (!await confirmBox('Выйти из аккаунта?', 'Друзья и комнаты будут недоступны, пока ты снова не войдёшь. Плейлисты и настройки останутся.', 'Выйти')) return;
    if (A.room) { try { await net('POST', `/rooms/${A.room.id}/leave`, {}); } catch (e) { /* ок */ } }
    await api('accLogout'); A.me = null; A.room = null; A.friends = {friends: [], incoming: [], outgoing: []};
    await refreshInfo(); renderAll(); showAuth();
  }

  /* ---------- экран входа / регистрации ---------- */
  const localOnly = () => !!(A.info && /127\.0\.0\.1|localhost/.test(A.info.server) && !(A.info.host && A.info.host.share));
  function hostLabel() {
    const s = A.info ? A.info.server : '';
    return /127\.0\.0\.1|localhost/.test(s) ? 'этот компьютер' : s.replace(/^https?:\/\//, '');
  }
  function showAuth(mode) {
    if (mode) A.authMode = mode;
    const reg = A.authMode === 'register', el = $('#auth');
    el.innerHTML = `<div class="auth-bg"><i></i><i></i><i></i></div>
      <div class="auth-wrap">
        <div class="auth-hero">
          <img src="../assets/icon.png" alt="">
          <h1>Sonora</h1>
          <p>Твоя музыка, друзья и совместное прослушивание — в одном месте.</p>
          <ul><li>${SVG.user}<span>Профиль с аватаркой, баннером и любимыми треками</span></li>
            <li>${SVG.users}<span>Друзья видят, что ты слушаешь прямо сейчас</span></li>
            <li>${SVG.head}<span>Комнаты: слушайте один трек синхронно и болтайте в чате</span></li></ul>
        </div>
        <form class="auth-card" id="authForm" autocomplete="off">
          <div class="auth-tabs"><button type="button" data-am="login" class="${reg ? '' : 'on'}">Вход</button><button type="button" data-am="register" class="${reg ? 'on' : ''}">Регистрация</button></div>
          <h2>${reg ? 'Создай аккаунт' : 'С возвращением'}</h2>
          <p class="muted">${reg ? 'Пара секунд — и можно добавлять друзей.' : 'Войди, чтобы увидеть друзей и комнаты.'}</p>
          ${reg ? '<label class="af"><span>Имя</span><input class="field" name="name" maxlength="40" placeholder="Как тебя показывать друзьям"></label>' : ''}
          <label class="af"><span>Логин</span><input class="field" name="login" maxlength="24" placeholder="${reg ? 'латиница, цифры, _ и .' : 'твой логин'}" spellcheck="false"></label>
          <label class="af"><span>Пароль</span><input class="field" name="password" type="password" maxlength="128" placeholder="${reg ? 'не меньше 6 символов' : '••••••'}"></label>
          ${reg ? '<label class="af"><span>Повтори пароль</span><input class="field" name="password2" type="password" maxlength="128"></label>' : ''}
          <div class="auth-err" id="authErr"></div>
          <button class="btn big" type="submit" id="authGo">${reg ? 'Зарегистрироваться' : 'Войти'}</button>
          <div class="auth-server"><span class="sdot ${A.info && A.info.host.error ? 'bad' : ''}"></span><span>Сервер: <b>${esc(hostLabel())}</b></span><button type="button" class="link" id="authSrv">Изменить</button></div>
          <button type="button" class="link skip" id="authSkip">Продолжить без аккаунта</button>
        </form>
      </div>`;
    el.classList.remove('hidden'); document.body.classList.add('auth-open');
    const form = el.querySelector('#authForm');
    el.querySelectorAll('[data-am]').forEach(b => b.onclick = () => showAuth(b.dataset.am));
    el.querySelector('#authSkip').onclick = () => { hideAuth(); setSetting('accSkip', true, true); toast('Войти можно в любой момент — кнопка справа сверху'); };
    el.querySelector('#authSrv').onclick = serverDialog;
    form.querySelector('input').focus();
    if (A.info && A.info.host.error && /127\.0\.0\.1|localhost/.test(A.info.server)) el.querySelector('#authErr').textContent = 'Встроенный сервер не запустился: ' + A.info.host.error;
    form.onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(form)), err = el.querySelector('#authErr'), btn = el.querySelector('#authGo');
      err.textContent = '';
      const login = (f.login || '').trim().toLowerCase();
      if (!login || !f.password) { err.textContent = 'Заполни логин и пароль'; return; }
      if (reg) {
        if (!/^[a-z0-9_.]{3,24}$/.test(login)) { err.textContent = 'Логин: 3–24 символа — латиница, цифры, _ и .'; return; }
        if (f.password.length < 6) { err.textContent = 'Пароль — минимум 6 символов'; return; }
        if (f.password !== f.password2) { err.textContent = 'Пароли не совпадают'; return; }
      }
      btn.disabled = true; btn.textContent = reg ? 'Создаю аккаунт…' : 'Вхожу…';
      try {
        A.me = await api('accAuth', {mode: A.authMode, login, password: f.password, name: (f.name || '').trim()});
        S.set.accSkip = false;
        await refreshInfo();
        hideAuth(); renderAll(); loadFriends(); loadRoom(); presence(true);
        toast(reg ? `Добро пожаловать, ${A.me.name}!` : `Привет, ${A.me.name}!`);
        if (reg) setTimeout(() => openProfile(A.me.id, true), 300);
      } catch (ex) {
        err.textContent = ex.message; btn.disabled = false; btn.textContent = reg ? 'Зарегистрироваться' : 'Войти';
      }
    };
  }
  function hideAuth() { $('#auth').classList.add('hidden'); $('#auth').innerHTML = ''; document.body.classList.remove('auth-open'); }

  function serverDialog() {
    const cur = A.info ? A.info.server : '';
    modal(`<h3>Сервер Sonora</h3>
      <p class="muted">Аккаунты, друзья и комнаты живут на сервере. По умолчанию он запущен прямо в Sonora на этом компьютере.
        Чтобы быть в одной сети с друзьями, все должны указать <b>один и тот же</b> адрес — например, IP компьютера, где запущен сервер, или адрес своего VPS.</p>
      <label class="af"><span>Адрес</span><input class="field" id="srvIn" style="width:100%" value="${esc(cur)}" placeholder="http://192.168.1.10:8787"></label>
      <div class="srv-quick"><button class="ghost sm" data-srv="http://127.0.0.1:8787">Этот компьютер</button></div>
      <div class="auth-err" id="srvErr"></div>
      <div class="row"><button class="ghost" id="srvTest">Проверить</button><div class="sp"></div><button class="ghost" id="srvNo">Отмена</button><button class="btn" id="srvOk">Сохранить</button></div>`, box => {
      const inp = box.querySelector('#srvIn'), err = box.querySelector('#srvErr');
      box.querySelectorAll('[data-srv]').forEach(b => b.onclick = () => { inp.value = b.dataset.srv; });
      box.querySelector('#srvNo').onclick = closeModal;
      box.querySelector('#srvTest').onclick = async () => {
        err.className = 'auth-err'; err.textContent = 'Проверяю…';
        try { const d = await api('accPing', inp.value); err.className = 'auth-ok'; err.textContent = `Работает: Sonora Server ${d.version}, ${plural(d.users, 'аккаунт', 'аккаунта', 'аккаунтов')}`; }
        catch (e) { err.className = 'auth-err'; err.textContent = e.message; }
      };
      box.querySelector('#srvOk').onclick = async () => {
        try {
          await api('accPing', inp.value);
          const wasIn = logged();
          A.info = await api('accSetServer', inp.value);
          closeModal();
          if (wasIn && !A.info.loggedIn) { A.me = null; A.room = null; toast('Сервер изменён — войди в аккаунт на новом сервере'); }
          else toast('Сервер сохранён');
          renderAll();
          if (!A.info.loggedIn) showAuth();
        } catch (e) { err.className = 'auth-err'; err.textContent = e.message; }
      };
    });
  }

  /* ---------- профиль ---------- */
  function openProfile(id, edit) { A.profileId = id; A.profile = null; show('profile'); if (edit) setTimeout(() => editProfile(), 200); }
  async function loadProfile() {
    if (!logged()) return renderProfile();
    const id = A.profileId || A.me.id;
    try { A.profile = id === A.me.id ? await net('GET', '/me') : await net('GET', '/users/' + encodeURIComponent(id)); if (A.profile.relation === 'self') A.me = A.profile, renderChip(); }
    catch (e) { A.profile = {error: e.message}; }
    renderProfile();
  }
  function renderProfile() {
    const box = $('#profileBody'); if (!box) return;
    if (!logged()) { box.innerHTML = guestBlock('Профиль появится после входа', 'Аватарка, баннер, любимые треки и друзья.'); return; }
    const p = A.profile;
    if (!p) { box.innerHTML = '<div class="pf-skel"><div class="skeleton" style="height:220px;border-radius:22px"></div></div>'; return; }
    if (p.error) { box.innerHTML = empty(p.error); return; }
    const self = p.relation === 'self';
    const rel = {
      friend: `<button class="ghost" data-pf="msg">${SVG.check}<span>Вы друзья</span></button>`,
      incoming: `<button class="btn" data-pf="accept">${SVG.check}<span>Принять заявку</span></button><button class="ghost" data-pf="decline">Отклонить</button>`,
      outgoing: `<button class="ghost" data-pf="cancel">Заявка отправлена · отменить</button>`,
      none: `<button class="btn" data-pf="add">${SVG.plus}<span>Добавить в друзья</span></button>`,
    }[p.relation] || '';
    const st = p.status && p.status.track ? p.status : null;
    const joinable = p.room && (!A.room || A.room.id !== p.room.id);
    box.innerHTML = `<div class="pf">
      <div class="pf-banner" style="--c:${esc(color(p))}">${p.banner ? `<img src="${esc(p.banner)}" alt="">` : ''}${self ? `<button class="pf-cam" data-pf="banner" title="Сменить баннер">${SVG.cam}<span>Баннер</span></button>` : ''}</div>
      <div class="pf-head">
        <div class="pf-av">${av(p, 'xl dot')}${self ? `<button class="pf-cam round" data-pf="avatar" title="Сменить аватарку">${SVG.cam}</button>` : ''}</div>
        <div class="pf-name"><h1>${esc(p.name)}</h1><span>@${esc(p.login)} · ${p.online ? '<b class="on">в сети</b>' : 'был(а) ' + esc(ago(p.lastSeen))}</span></div>
        <div class="sp"></div>
        <div class="pf-acts">${self ? `<button class="ghost" data-pf="edit">${SVG.edit}<span>Редактировать</span></button>` : rel}
          ${!self && p.relation === 'friend' && A.room && !A.room.members.some(m => m.id === p.id) ? `<button class="ghost" data-pf="invite">${SVG.head}<span>Позвать в комнату</span></button>` : ''}
          ${!self && p.relation === 'friend' && joinable ? `<button class="btn" data-pf="join">${SVG.head}<span>Слушать вместе</span></button>` : ''}
          ${!self && p.relation === 'friend' ? `<button class="icon" data-pf="more" title="Ещё">${SVG.more}</button>` : ''}</div>
      </div>
      ${p.bio ? `<p class="pf-bio">${esc(p.bio)}</p>` : self ? '<p class="pf-bio muted">Расскажи о себе — нажми «Редактировать».</p>' : ''}
      <div class="pf-stats"><span><b>${p.friendsCount}</b> ${plural(p.friendsCount, 'друг', 'друга', 'друзей').replace(/^\d+ /, '')}</span>
        ${!self && p.mutual ? `<span><b>${p.mutual}</b> общих</span>` : ''}
        <span>В Sonora с ${new Date(p.created).toLocaleDateString('ru-RU', {month: 'long', year: 'numeric'})}</span></div>
      <div class="pf-grid">
        <div class="pf-col">
          ${st ? `<div class="card pf-now"><div class="pf-lbl">${st.playing ? '<span class="eqbars"><i></i><i></i><i></i></span> Сейчас слушает' : 'На паузе'}</div>
            <div class="pf-track">${st.track.artwork ? `<img src="${esc(st.track.artwork)}" alt="">` : '<span class="ph"></span>'}<div><b>${esc(st.track.title)}</b><span>${esc(st.track.artist)}</span></div>
            ${!self && st.track.source !== 'local' ? `<button class="ghost sm" data-pf="listen">${SVG.play}<span>Слушать тоже</span></button>` : ''}</div></div>` : ''}
          <div class="card pf-show"><div class="pf-sec"><b>Любимые треки</b>${self ? '<button class="ghost sm" data-pf="showcase">Выбрать</button>' : ''}</div>
            ${p.showcase && p.showcase.length ? `<div class="pf-tracks">${p.showcase.map((t, i) => `<button class="pf-t" data-sc="${i}"><span class="c">${t.artwork ? `<img src="${esc(t.artwork)}" alt="">` : ''}<i>${SVG.play}</i></span><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></button>`).join('')}</div>`
              : `<p class="muted small">${self ? 'Покажи друзьям до 8 треков из своего избранного.' : 'Пока ничего не выбрано.'}</p>`}</div>
        </div>
        <div class="card pf-friends"><div class="pf-sec"><b>Друзья</b><span class="muted">${p.friendsCount}</span>${self ? '<button class="ghost sm" data-go="friends">Все</button>' : ''}</div>
          ${p.friends && p.friends.length ? `<div class="pf-fr">${p.friends.map(f => `<button data-user="${esc(f.id)}" title="${esc(f.name)}">${av(f, 'md dot')}<span>${esc(f.name)}</span></button>`).join('')}</div>` : `<p class="muted small">${self ? 'Найди друзей во вкладке «Друзья».' : 'Пока нет друзей.'}</p>`}</div>
      </div></div>`;
  }
  async function profileAction(act, el) {
    const p = A.profile; if (!p) return;
    try {
      if (act === 'edit') return editProfile();
      if (act === 'avatar' || act === 'banner') return quickImage(act);
      if (act === 'showcase') return pickShowcase();
      if (act === 'add') { await net('POST', '/friends/request', {id: p.id}); toast('Заявка отправлена'); }
      if (act === 'accept') { await net('POST', '/friends/accept', {id: p.id}); toast(`${p.name} теперь твой друг`); }
      if (act === 'decline' || act === 'cancel') await net('POST', '/friends/decline', {id: p.id});
      if (act === 'invite') return invite(p);
      if (act === 'join') return joinRoom({id: p.room.id});
      if (act === 'listen') { playList([p.status.track], 0, {title: `Слушает ${p.name}`}); toast('Включаю тот же трек'); return; }
      if (act === 'more') {
        const r = el.getBoundingClientRect();
        return popMenu([{label: 'Удалить из друзей', icon: SVG.x, fn: async () => {
          if (!await confirmBox(`Удалить ${p.name} из друзей?`, 'Заявку можно будет отправить снова.', 'Удалить')) return;
          await net('POST', '/friends/remove', {id: p.id}).catch(e => toast(e.message, true)); loadProfile(); loadFriends();
        }}], r.right, r.bottom + 6);
      }
      loadProfile(); loadFriends();
    } catch (e) { toast(e.message, true); }
  }
  async function quickImage(kind) {
    const f = await pickFile(); if (!f) return;
    try {
      const data = kind === 'avatar' ? await prepImage(f, 320, 320, 600e3) : await prepImage(f, 1500, 500, 2.4e6);
      A.profile = A.me = await net('PATCH', '/me', {[kind]: data});
      renderProfile(); renderChip(); toast(kind === 'avatar' ? 'Аватарка обновлена' : 'Баннер обновлён');
    } catch (e) { toast(e.message, true); }
  }
  function editProfile() {
    const me = A.me; if (!me) return;
    const d = {name: me.name, bio: me.bio || '', color: color(me), avatar: me.avatar || '', banner: me.banner || ''};
    const draw = box => {
      box.querySelector('.ep-prev').innerHTML = `<div class="ep-banner" style="--c:${esc(d.color)}">${d.banner ? `<img src="${esc(d.banner)}" alt="">` : ''}</div>
        <div class="ep-av">${av({name: d.name || me.login, avatar: d.avatar, color: d.color}, 'lg')}</div>
        <div class="ep-n"><b>${esc(d.name || me.login)}</b><span>@${esc(me.login)}</span></div>`;
      box.querySelectorAll('[data-ec]').forEach(b => b.classList.toggle('on', b.dataset.ec === d.color));
    };
    modal(`<h3>Профиль</h3><div class="ep-prev"></div>
      <div class="ep-row"><button class="ghost" data-ei="avatar">${SVG.cam}<span>Аватарка</span></button><button class="ghost" data-ei="banner">${SVG.cam}<span>Баннер</span></button>
        <button class="ghost sm" data-ex="avatar">Убрать аватарку</button><button class="ghost sm" data-ex="banner">Убрать баннер</button></div>
      <label class="af"><span>Имя</span><input class="field" id="epName" maxlength="40" value="${esc(d.name)}"></label>
      <label class="af"><span>О себе</span><textarea class="field" id="epBio" maxlength="300" rows="3" placeholder="Что слушаешь, откуда ты…">${esc(d.bio)}</textarea></label>
      <div class="af"><span>Цвет профиля</span><div class="swatches">${COLORS.map(c => `<button style="background:${c}" data-ec="${c}"></button>`).join('')}<input type="color" id="epColor" value="${esc(d.color)}" title="Свой цвет"></div></div>
      <p class="muted small">Аватарка обрезается до квадрата, баннер — до 3 : 1. GIF тоже можно (до 600 КБ и 2,4 МБ).</p>
      <div class="row"><button class="ghost" id="epNo">Отмена</button><button class="btn" id="epOk">Сохранить</button></div>`, box => {
      draw(box);
      box.querySelector('#epName').oninput = e => { d.name = e.target.value; draw(box); };
      box.querySelector('#epBio').oninput = e => { d.bio = e.target.value; };
      box.querySelector('#epColor').oninput = e => { d.color = e.target.value; draw(box); };
      box.querySelectorAll('[data-ec]').forEach(b => b.onclick = () => { d.color = b.dataset.ec; draw(box); });
      box.querySelectorAll('[data-ex]').forEach(b => b.onclick = () => { d[b.dataset.ex] = ''; draw(box); });
      box.querySelectorAll('[data-ei]').forEach(b => b.onclick = async () => {
        const f = await pickFile(); if (!f) return;
        try { d[b.dataset.ei] = b.dataset.ei === 'avatar' ? await prepImage(f, 320, 320, 600e3) : await prepImage(f, 1500, 500, 2.4e6); draw(box); } catch (e) { toast(e.message, true); }
      });
      box.querySelector('#epNo').onclick = closeModal;
      box.querySelector('#epOk').onclick = async e => {
        if (!d.name.trim()) return toast('Имя не может быть пустым', true);
        const patch = {name: d.name.trim(), bio: d.bio.trim(), color: d.color};
        if (d.avatar !== (me.avatar || '')) patch.avatar = d.avatar;
        if (d.banner !== (me.banner || '')) patch.banner = d.banner;
        e.target.disabled = true; e.target.textContent = 'Сохраняю…';
        try { A.me = await net('PATCH', '/me', patch); A.profile = A.me; closeModal(); renderChip(); renderProfile(); toast('Профиль сохранён'); }
        catch (ex) { toast(ex.message, true); e.target.disabled = false; e.target.textContent = 'Сохранить'; }
      };
    });
  }
  function pickShowcase() {
    const liked = (S.lib.liked || []).filter(syncable);
    if (!liked.length) return toast('Сначала добавь треки в избранное (♥)', true);
    const chosen = new Set((A.me.showcase || []).map(t => String(t.id)));
    const draw = box => {
      box.querySelector('#scList').innerHTML = liked.slice(0, 400).map(t => `<button class="sc-row${chosen.has(String(t.id)) ? ' on' : ''}" data-id="${esc(t.id)}">${t.artwork ? `<img src="${esc(t.artwork)}" alt="">` : '<span class="ph"></span>'}<div><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></div><i>${SVG.check}</i></button>`).join('');
      box.querySelector('#scCount').textContent = `${chosen.size} / 8`;
    };
    modal(`<h3>Любимые треки в профиле <small class="muted" id="scCount"></small></h3><p class="muted small">Выбери до 8 треков из избранного — друзья смогут включить их из твоего профиля.</p>
      <div id="scList" class="sc-list"></div><div class="row"><button class="ghost" id="scNo">Отмена</button><button class="btn" id="scOk">Сохранить</button></div>`, box => {
      draw(box);
      box.querySelector('#scList').onclick = e => {
        const b = e.target.closest('[data-id]'); if (!b) return;
        const id = b.dataset.id;
        if (chosen.has(id)) chosen.delete(id); else if (chosen.size < 8) chosen.add(id); else return toast('Не больше 8 треков');
        draw(box);
      };
      box.querySelector('#scNo').onclick = closeModal;
      box.querySelector('#scOk').onclick = async () => {
        const list = [...chosen].map(id => liked.find(t => String(t.id) === id) || (A.me.showcase || []).find(t => String(t.id) === id)).filter(Boolean).map(strip);
        try { A.me = A.profile = await net('PATCH', '/me', {showcase: list}); closeModal(); renderProfile(); toast('Сохранено'); } catch (e) { toast(e.message, true); }
      };
    });
  }

  /* ---------- друзья ---------- */
  function guestBlock(title, text) {
    return `<div class="guest-block">${SVG.users}<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><div class="row-btns"><button class="btn" data-acc="login">Войти</button><button class="ghost" data-acc="register">Создать аккаунт</button></div></div>`;
  }
  function friendCard(u, kind) {
    const btns = {
      friend: `${u.room && (!A.room || A.room.id !== u.room.id) ? `<button class="btn sm" data-fa="join" title="Комната «${esc(u.room.name)}»">${SVG.head}<span>Присоединиться</span></button>` : ''}
        ${A.room && !A.room.members.some(m => m.id === u.id) && u.online ? `<button class="ghost sm" data-fa="invite">${SVG.head}<span>Позвать</span></button>` : ''}
        ${u.status && u.status.track && u.status.track.source !== 'local' ? `<button class="icon" data-fa="listen" title="Включить тот же трек">${SVG.play}</button>` : ''}
        <button class="icon" data-fa="more" title="Ещё">${SVG.more}</button>`,
      incoming: `<button class="btn sm" data-fa="accept">${SVG.check}<span>Принять</span></button><button class="ghost sm" data-fa="decline">Отклонить</button>`,
      outgoing: `<button class="ghost sm" data-fa="cancel">Отменить заявку</button>`,
      none: `<button class="btn sm" data-fa="add">${SVG.plus}<span>Добавить</span></button>`,
      friendS: `<button class="ghost sm" disabled>${SVG.check}<span>Друг</span></button>`,
    }[kind] || '';
    return `<div class="fr-card" data-uid="${esc(u.id)}">
      <button class="fr-main" data-user="${esc(u.id)}">${av(u, 'md dot')}<div><b>${esc(u.name)}</b><span class="lg">@${esc(u.login)}</span>${kind === 'friend' ? statusLine(u) : ''}
        ${kind === 'friend' && u.room ? `<span class="fr-room">${SVG.head} в комнате «${esc(u.room.name)}» · ${u.room.count}</span>` : ''}</div></button>
      <div class="fr-acts">${btns}</div></div>`;
  }
  function renderFriends() {
    const box = $('#friendsBody'); if (!box) return;
    if (!logged()) { box.innerHTML = guestBlock('Друзья появятся после входа', 'Добавляй друзей по логину, смотри, кто что слушает, и зови в комнату.'); return; }
    const F = A.friends, on = F.friends.filter(f => f.online).length;
    const tabs = [['friends', 'Друзья', F.friends.length], ['requests', 'Заявки', F.incoming.length], ['find', 'Найти', '']];
    let body;
    if (A.tab === 'friends') {
      body = F.friends.length ? `<div class="fr-sub muted">${on ? `В сети — ${on}` : 'Сейчас никого нет в сети'}</div><div class="fr-list">${F.friends.map(f => friendCard(f, 'friend')).join('')}</div>`
        : `<div class="guest-block">${SVG.users}<h2>Пока нет друзей</h2><p class="muted">Найди друга по логину или имени — он получит заявку.</p><div class="row-btns"><button class="btn" data-ftab="find">Найти друзей</button></div></div>`;
    } else if (A.tab === 'requests') {
      body = (F.incoming.length ? `<div class="fr-sub">Входящие</div><div class="fr-list">${F.incoming.map(f => friendCard(f, 'incoming')).join('')}</div>` : '')
        + (F.outgoing.length ? `<div class="fr-sub">Отправленные</div><div class="fr-list">${F.outgoing.map(f => friendCard(f, 'outgoing')).join('')}</div>` : '')
        || empty('Заявок нет');
    } else {
      body = `<div class="fr-search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input class="field" id="frQ" placeholder="Логин или имя друга" value="${esc(A.q)}" spellcheck="false"></div>
        <p class="muted small">Твой логин для друзей: <b class="mono">@${esc(A.me.login)}</b> <button class="link" data-copy="${esc(A.me.login)}">скопировать</button></p>
        <div class="fr-list" id="frRes">${A.q ? (A.search.length ? A.search.map(u => friendCard(u, u.relation === 'friend' ? 'friendS' : u.relation)).join('') : empty('Никого не нашлось')) : ''}</div>`;
    }
    box.innerHTML = `<div class="head-row"><h1>Друзья</h1><div class="sp"></div><button class="ghost" data-user="${esc(A.me.id)}">${SVG.user}<span>Мой профиль</span></button></div>
      <div class="fr-tabs">${tabs.map(([k, l, n]) => `<button data-ftab="${k}" class="${A.tab === k ? 'on' : ''}">${l}${n ? `<em${k === 'requests' ? ' class="hot"' : ''}>${n}</em>` : ''}</button>`).join('')}</div>${body}`;
    const q = box.querySelector('#frQ');
    if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); q.oninput = () => { A.q = q.value.trim(); clearTimeout(q._t); q._t = setTimeout(doSearch, 300); }; }
  }
  async function doSearch() {
    if (!A.q) { A.search = []; return renderFriends(); }
    try { A.search = await net('GET', '/users/search?q=' + encodeURIComponent(A.q)); } catch (e) { A.search = []; toast(e.message, true); }
    const res = $('#frRes');
    if (res && S.view === 'friends' && A.tab === 'find') res.innerHTML = A.search.length ? A.search.map(u => friendCard(u, u.relation === 'friend' ? 'friendS' : u.relation)).join('') : empty('Никого не нашлось');
  }
  async function friendAction(act, uid, el) {
    const all = [...A.friends.friends, ...A.friends.incoming, ...A.friends.outgoing, ...A.search];
    const u = all.find(x => x.id === uid); if (!u) return;
    try {
      if (act === 'add') { const r = await net('POST', '/friends/request', {id: uid}); toast(r.relation === 'friend' ? `${u.name} теперь твой друг` : 'Заявка отправлена'); }
      if (act === 'accept') { await net('POST', '/friends/accept', {id: uid}); toast(`${u.name} теперь твой друг`); }
      if (act === 'decline' || act === 'cancel') await net('POST', '/friends/decline', {id: uid});
      if (act === 'join') return joinRoom({id: u.room.id});
      if (act === 'invite') return invite(u);
      if (act === 'listen') { playList([u.status.track], 0, {title: `Слушает ${u.name}`}); toast('Включаю тот же трек'); return; }
      if (act === 'more') {
        const r = el.getBoundingClientRect();
        return popMenu([
          {label: 'Профиль', icon: SVG.user, fn: () => openProfile(uid)},
          ...(A.room && !A.room.members.some(m => m.id === uid) ? [{label: 'Позвать в комнату', icon: SVG.head, fn: () => invite(u)}] : []),
          '-',
          {label: 'Удалить из друзей', icon: SVG.x, fn: async () => {
            if (!await confirmBox(`Удалить ${u.name} из друзей?`, 'Заявку можно будет отправить снова.', 'Удалить')) return;
            try { await net('POST', '/friends/remove', {id: uid}); loadFriends(); } catch (e) { toast(e.message, true); }
          }},
        ], r.right, r.bottom + 6);
      }
      if (A.tab === 'find') doSearch();
      loadFriends(); refreshMe();
    } catch (e) { toast(e.message, true); }
  }

  /* ---------- комнаты ---------- */
  const R = {quietUntil: 0, ignorePauseUntil: 0, lastRev: 0, qsig: '', wantQ: false, forcePlay: false, bT: null, warned: 0, denyT: 0};
  const isHost = () => A.room && A.me && A.room.host === A.me.id;
  const canControl = () => A.room && A.me && (A.room.open || A.room.host === A.me.id);
  const quiet = () => Date.now() < R.quietUntil;

  function setRoom(room, initial) {
    const was = A.room;
    if (!room || was?.id!==room.id) {
      clearTimeout(R.bT);
      R.qsig=''; R.wantQ=R.forcePlay=false; R.quietUntil=R.ignorePauseUntil=0;
    }
    if (!room) {
      A.room = null; R.lastRev = 0;
      if (was && !initial) toast('Ты вышел из комнаты');
      return renderAll();
    }
    const first = !was || was.id !== room.id;
    A.room = room;
    if (first) {
      R.lastRev = 0;
      if (room.state && room.state.track && !(isHost() && S.cur && room.state.by === A.me.id)) applyState(room.state, true);
      else if (isHost() && S.cur) broadcast(true);
    }
    renderChip(); renderBadges();
    if (S.view === 'room') renderRoom();
  }
  function onRoomState(st) {
    if (!A.room) return;
    const prev = A.room.state || {};
    if (st.rev && st.rev < Math.max(prev.rev || 0,R.lastRev)) return;
    if (!st.queue) st.queue = prev.queue || [];
    A.room.state = st;
    if (S.view === 'room') renderRoomNow();
    if (st.by === A.me.id) { R.lastRev = Math.max(R.lastRev, st.rev); return; }
    applyState(st);
  }
  let syncTicket = 0;
  async function applyState(st, force, tick = false) {
    const room = A.room, snapshot = S.queue, current = S.cur, idx = S.idx;
    if (!room || !st?.track || !syncable(st.track)) return;
    if (!tick && !force && st.rev && st.rev <= R.lastRev) return;
    const incoming = tick ? [] : (st.queue || []).filter(syncable);
    const ticket = ++syncTicket;
    let action;
    try {
      action = await api('sync',{
        tick,idx,current:current?.id,track:st.track.id,duration:st.track.duration,remoteIdx:st.idx,
        local:tick ? [] : snapshot.map(t=>syncable(t) ? t.id : null),incoming:incoming.map(t=>t.id),
        now:serverNow(),at:st.at,pos:st.pos,playing:!!st.playing,time:audio.currentTime*1000,
        paused:audio.paused,loaded:!!(audio.currentSrc || S.hls)
      });
    } catch(e) { if (ticket===syncTicket && !tick) toast(e.message,true); return; }
    if (!action || ticket!==syncTicket || room!==A.room || st!==room.state ||
        current!==S.cur || snapshot!==S.queue || idx!==S.idx) return;
    R.quietUntil = Date.now()+action.quiet;
    if (!tick) {
      R.lastRev = Math.max(R.lastRev, st.rev || 0);
      if (action.replace) {
        S.queue = incoming; S.orig = incoming.slice();
        S.source = {title:'Комната «'+room.name+'»',artwork:st.track.artwork,open:{view:'room'}};
        renderSource();
      }
      if (action.insert) { S.queue.splice(action.idx,0,st.track); S.orig.push(st.track); }
      S.idx = action.idx; R.qsig = sig(S.queue);
      if (action.load !== undefined) { R.ignorePauseUntil=R.quietUntil; load(action.load,st.playing); return; }
      if (action.replace || action.insert || idx!==S.idx) renderQueue();
    }
    if (action.seek!==undefined) seekTo(action.seek/1000);
    if (action.play===true) play();
    if (action.play===false) { audio.pause(); audio.volume = targetVol(); }
  }
  // отправить своё состояние в комнату (с задержкой, чтобы склеить пачку событий)
  function broadcast(withQueue, forcePlay) {
    if (!A.room || quiet()) return;
    R.wantQ = R.wantQ || !!withQueue; R.forcePlay = R.forcePlay || !!forcePlay;
    clearTimeout(R.bT); R.bT = setTimeout(sendState, 150);
  }
  async function sendState() {
    if (!A.room) return;
    const t = S.cur, wq = R.wantQ, fp = R.forcePlay; R.wantQ = R.forcePlay = false;
    if (!t) return;
    if (!canControl()) return deny();
    if (!syncable(t)) {
      if (Date.now() - R.warned > 20000) { R.warned = Date.now(); toast('Свои файлы не передаются в комнату — друзья их не услышат. Включи трек из SoundCloud или VK', true); }
      return;
    }
    const q = S.queue.filter(syncable);
    const body = {track: strip(t), playing: fp ? true : !audio.paused, pos: fp ? 0 : Math.round((audio.currentTime || 0) * 1000), idx: Math.max(0, q.indexOf(t))};
    const room = A.room, signature=sig(S.queue);
    if (wq || signature !== R.qsig) body.queue=q.slice(0,300).map(strip);
    try {
      const r=await net('POST','/rooms/'+room.id+'/state',body);
      if (room!==A.room || r.rev < R.lastRev) return;
      if (body.queue) R.qsig=signature;
      R.lastRev=Math.max(R.lastRev,r.rev);
    } catch(e) {
      if (room!==A.room) return;
      if (/хозяин/i.test(e.message)) deny(); else toast(e.message,true);
    }
  }
  function deny() {
    if (Date.now() - R.denyT > 4000) { R.denyT = Date.now(); toast('В этой комнате управляет хозяин — твои действия не влияют на других', true); }
    const room = A.room;
    if (room?.state) setTimeout(() => { if (A.room===room) applyState(room.state,true); },300);
  }
  // проверка рассинхрона: раз в 4 секунды подтягиваемся к общему времени
  setInterval(() => {
    const st = A.room && A.room.state;
    if (!st || !st.track || !S.cur || quiet() || st.by === A.me?.id) return;
    if (audio.readyState >= 3 && st.playing && !audio.paused) applyState(st,false,true);
  }, 4000);

  audio.addEventListener('playing', () => { if (A.room && !quiet()) broadcast(false); presence(); });
  audio.addEventListener('pause', () => {
    presence();
    if (!A.room || quiet() || audio.ended || Date.now() < R.ignorePauseUntil) return;
    broadcast(false);
  });
  audio.addEventListener('seeked', () => { if (A.room && !quiet() && Date.now() > R.ignorePauseUntil) broadcast(false); });

  async function createRoom() {
    if (!logged()) return showAuth();
    const name = ($('#rmName')?.value || '').trim(), open = !$('#rmHostOnly')?.classList.contains('on');
    try {
      const r = await net('POST', '/rooms', {name, open});
      setRoom(r); toast('Комната создана — позови друзей');
      if (!S.cur) toast('Включи любой трек — он заиграет у всех в комнате');
      // ДОБАВЛЕНО: самая частая причина «Слушать вместе не работает» — у каждого свой локальный сервер
      if (localOnly()) setTimeout(() => toast('Сервер сейчас только на этом ПК — друзья не увидят комнату. Включи «Пускать друзей по сети» или укажите общий сервер', true), 2800);
    } catch (e) { toast(e.message, true); }
  }
  async function joinRoom(arg) {
    if (!logged()) return showAuth();
    if (A.room && arg.id === A.room.id) return show('room');
    if (A.room && !await confirmBox('Перейти в другую комнату?', `Ты выйдешь из «${A.room.name}».`, 'Перейти')) return;
    try { const r = await net('POST', '/rooms/join', arg); A.room = null; setRoom(r); show('room'); toast(`Ты в комнате «${r.name}»`); }
    catch (e) { toast(e.message, true); }
  }
  async function leaveRoom() {
    if (!A.room) return;
    try { await net('POST', `/rooms/${A.room.id}/leave`, {}); } catch (e) { /* сервер сам уберёт */ }
    A.room = null; R.lastRev = 0; A.unread = 0; renderAll(); toast('Ты вышел из комнаты');
  }
  async function invite(u) {
    if (!A.room) {
      if (!await confirmBox(`Позвать ${u.name}?`, 'Сначала создадим комнату — потом друг получит приглашение.', 'Создать комнату')) return;
      await createRoom(); if (!A.room) return;
    }
    try { await net('POST', `/rooms/${A.room.id}/invite`, {id: u.id}); toast(`${u.name} получил приглашение`); } catch (e) { toast(e.message, true); }
  }
  function inviteDialog() {
    const list = A.friends.friends.filter(f => !A.room.members.some(m => m.id === f.id));
    modal(`<h3>Позвать друзей</h3>
      <p class="muted small">Или отправь код комнаты: <b class="code">${esc(A.room.code)}</b> <button class="link" data-copy="${esc(A.room.code)}">скопировать</button></p>
      <div class="inv-list">${list.length ? list.map(f => `<div class="inv-row">${av(f, 'sm dot')}<div><b>${esc(f.name)}</b>${statusLine(f)}</div><button class="ghost sm" data-inv="${esc(f.id)}">Позвать</button></div>`).join('') : empty('Все друзья уже здесь — или пока нет друзей')}</div>
      <div class="row"><button class="btn" id="invOk">Готово</button></div>`, box => {
      box.querySelector('#invOk').onclick = closeModal;
      box.onclick = async e => {
        const b = e.target.closest('[data-inv]'); if (!b) return;
        try { await net('POST', `/rooms/${A.room.id}/invite`, {id: b.dataset.inv}); b.textContent = 'Приглашён ✓'; b.disabled = true; } catch (ex) { toast(ex.message, true); }
      };
    });
  }
  function showInvite({room, from}) {
    let box = $('#invites');
    if (!box) { box = document.createElement('div'); box.id = 'invites'; document.body.appendChild(box); }
    const el = document.createElement('div'); el.className = 'invite-card';
    el.innerHTML = `${av(from, 'md')}<div class="ic-t"><b>${esc(from.name)}</b><span>зовёт слушать вместе в «${esc(room.name)}» · ${plural(room.count, 'участник', 'участника', 'участников')}</span></div>
      <div class="ic-b"><button class="btn sm" data-ic="join">Присоединиться</button><button class="ghost sm" data-ic="no">Позже</button></div>`;
    box.appendChild(el);
    const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 300); };
    el.querySelector('[data-ic=join]').onclick = () => { close(); joinRoom({id: room.id}); };
    el.querySelector('[data-ic=no]').onclick = close;
    setTimeout(close, 45000);
    if (document.hidden) try { new Notification('Sonora', {body: `${from.name} зовёт слушать вместе`, silent: true}); } catch (e) { /* без уведомлений */ }
  }

  function renderRoom() {
    const box = $('#roomBody'); if (!box) return;
    if (!logged()) { box.innerHTML = guestBlock('Слушайте музыку вместе', 'Создай комнату, позови друга — и треки будут играть у вас одновременно.'); return; }
    if (!A.room) {
      const inRooms = A.friends.friends.filter(f => f.room);
      box.innerHTML = `<div class="rm-hero">
        <div class="rm-hero-t"><span class="rm-ic">${SVG.head}</span><h1>Слушать вместе</h1><p class="muted">Один трек, одна перемотка, одна пауза — у всех в комнате одновременно. Плюс чат, чтобы обсудить.</p></div>
        <div class="rm-cards">
          <div class="card rm-card"><b>Создать комнату</b><input class="field" id="rmName" maxlength="60" placeholder="Комната ${esc(A.me.name)}">
            <label class="rm-opt"><button class="toggle" id="rmHostOnly"></button><span>Управляю только я<small>иначе переключать треки может любой участник</small></span></label>
            <button class="btn" data-rm="create">${SVG.plus}<span>Создать</span></button></div>
          <div class="card rm-card"><b>Войти по коду</b><input class="field code-in" id="rmCode" maxlength="8" placeholder="ABC123" spellcheck="false">
            <p class="muted small">Код показан у создателя комнаты.</p><button class="ghost" data-rm="join">Войти</button></div>
        </div>
        ${inRooms.length ? `<div class="fr-sub">Друзья в комнатах</div><div class="fr-list">${inRooms.map(f => friendCard(f, 'friend')).join('')}</div>` : ''}
      </div>`;
      const code = box.querySelector('#rmCode');
      code.oninput = () => { code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
      code.onkeydown = e => { if (e.key === 'Enter') joinRoom({code: code.value}); };
      box.querySelector('#rmHostOnly').onclick = e => e.currentTarget.classList.toggle('on');
      return;
    }
    const r = A.room, host = isHost();
    A.unread = 0; renderBadges();
    box.innerHTML = `<div class="head-row rm-head"><div><h1>${esc(r.name)}</h1>
        <span class="muted">${plural(r.members.length, 'участник', 'участника', 'участников')} · ${r.open ? 'управляют все' : 'управляет хозяин'}</span></div><div class="sp"></div>
        <button class="code-chip" data-copy="${esc(r.code)}" title="Скопировать код">${esc(r.code)}${SVG.copy}</button>
        <button class="btn" data-rm="invite">${SVG.plus}<span>Позвать</span></button>
        ${host ? `<button class="icon" data-rm="settings" title="Настройки комнаты">${SVG.gear}</button>` : ''}
        <button class="ghost" data-rm="leave">${SVG.out}<span>Выйти</span></button></div>
      <div class="rm-grid">
        <div class="rm-left">
          <div class="card rm-now" id="rmNow"></div>
          <div class="card rm-members"><div class="pf-sec"><b>В комнате</b></div>
            ${r.members.map(m => `<div class="rm-m">${av(m, 'sm dot')}<button class="link" data-user="${esc(m.id)}">${esc(m.name)}</button>${m.id === r.host ? `<span class="crown" title="Хозяин комнаты">${SVG.crown}</span>` : ''}${m.id === A.me.id ? '<span class="muted small">это ты</span>' : ''}<div class="sp"></div>
              ${host && m.id !== A.me.id ? `<button class="icon sm" data-mm="${esc(m.id)}" title="Действия">${SVG.more}</button>` : ''}</div>`).join('')}</div>
        </div>
        <div class="card rm-chat"><div class="pf-sec"><b>Чат</b></div><div class="chat-list" id="chatList"></div>
          <form class="chat-in" id="chatForm"><button type="button" class="icon" id="chatShare" title="Поделиться текущим треком">${SVG.heart}</button><input class="field" id="chatText" maxlength="500" placeholder="Сообщение…" autocomplete="off"><button class="icon send" type="submit" title="Отправить">${SVG.send}</button></form></div>
      </div>`;
    renderRoomNow();
    const list = box.querySelector('#chatList');
    list.innerHTML = (r.chat || []).map(chatMsg).join('') || '<div class="chat-empty muted small">Здесь пока тихо. Напиши первым!</div>';
    list.scrollTop = list.scrollHeight;
    box.querySelector('#chatForm').onsubmit = e => { e.preventDefault(); sendChat(); };
    box.querySelector('#chatShare').onclick = () => sendChat(true);
  }
  function renderRoomNow() {
    const el = $('#rmNow'); if (!el || !A.room) return;
    const st = A.room.state, t = st && st.track;
    const by = st && A.room.members.find(m => m.id === st.by);
    const q = (st && st.queue) || [], qi = t ? q.findIndex(x => String(x.id) === String(t.id)) : -1;
    const up = q.slice(qi + 1, qi + 6);
    const mine = S.cur && t && String(S.cur.id) === String(t.id);
    el.innerHTML = t ? `<div class="rm-track">${t.artwork ? `<img src="${esc(t.artwork)}" alt="">` : '<span class="ph"></span>'}<div><span class="pf-lbl">${st.playing ? '<span class="eqbars"><i></i><i></i><i></i></span> Играет у всех' : 'Пауза'}</span>
        <b>${esc(t.title)}</b><span>${esc(t.artist)}</span>${by ? `<small class="muted">включил(а) ${esc(by.name)}</small>` : ''}</div></div>
      <div class="row-btns tight">${!mine ? `<button class="btn sm" data-rm="sync">${SVG.sync}<span>Догнать комнату</span></button>` : '<span class="muted small">✓ Синхронизировано</span>'}<button class="ghost sm" data-go="now">Открыть плеер</button></div>
      ${up.length ? `<div class="rm-up"><span class="muted small">Дальше в очереди</span>${up.map(x => `<div class="rm-u">${x.artwork ? `<img src="${esc(x.artwork)}" alt="">` : '<span class="ph"></span>'}<b>${esc(x.title)}</b><span>${esc(x.artist)}</span></div>`).join('')}</div>` : ''}`
      : `<div class="rm-wait"><span class="rm-ic">${SVG.head}</span><b>Ничего не играет</b><span class="muted small">${canControl() ? 'Включи любой трек или плейлист — он заиграет у всех в комнате.' : 'Ждём, когда хозяин включит музыку.'}</span>
        ${canControl() && S.cur && syncable(S.cur) ? `<button class="btn sm" data-rm="push">${SVG.play}<span>Включить «${esc(S.cur.title.slice(0, 30))}» всем</span></button>` : ''}</div>`;
  }
  function chatMsg(m) {
    if (m.sys) return `<div class="msg sys">${esc(m.text)}</div>`;
    const mine = A.me && m.uid === A.me.id;
    const time = new Date(m.at).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'});
    const tr = m.track ? `<button class="msg-track" data-mt="${esc(m.id)}">${m.track.artwork ? `<img src="${esc(m.track.artwork)}" alt="">` : ''}<span><b>${esc(m.track.title)}</b><small>${esc(m.track.artist)}</small></span><i>${SVG.play}</i></button>` : '';
    return `<div class="msg${mine ? ' me' : ''}">${mine ? '' : av(m, 'xs')}<div class="bub"><span class="who">${mine ? '' : esc(m.name) + ' · '}${time}</span>${m.text && m.text !== '🎵' ? `<p>${esc(m.text)}</p>` : ''}${tr}</div></div>`;
  }
  function appendChat(m) {
    const list = $('#chatList'); if (!list) return;
    list.querySelector('.chat-empty')?.remove();
    const near = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    list.insertAdjacentHTML('beforeend', chatMsg(m));
    if (near || (A.me && m.uid === A.me.id)) list.scrollTop = list.scrollHeight;
    if (m.sys) renderRoomNow();
  }
  async function sendChat(share) {
    const inp = $('#chatText'); if (!inp || !A.room) return;
    const text = inp.value.trim();
    if (share && !S.cur) return toast('Сейчас ничего не играет');
    if (!text && !share) return;
    inp.value = '';
    try { await net('POST', `/rooms/${A.room.id}/chat`, share ? {text: text || '🎵', track: strip(S.cur)} : {text}); }
    catch (e) { toast(e.message, true); inp.value = text; }
  }
  async function roomAction(act, el) {
    const r = A.room;
    if (act === 'create') return createRoom();
    if (act === 'join') { const c = ($('#rmCode')?.value || '').trim(); if (c.length < 4) return toast('Введи код комнаты', true); return joinRoom({code: c}); }
    if (!r) return;
    if (act === 'leave') return leaveRoom();
    if (act === 'invite') return inviteDialog();
    if (act === 'sync') { R.lastRev = 0; return applyState(r.state, true); }
    if (act === 'push') return broadcast(true);
    if (act === 'settings') {
      const b = el.getBoundingClientRect();
      return popMenu([
        {label: 'Переименовать', icon: SVG.edit, fn: async () => { const n = await ask('Название комнаты', r.name); if (n) net('PATCH', `/rooms/${r.id}`, {name: n}).catch(e => toast(e.message, true)); }},
        {label: r.open ? 'Управлять только мне' : 'Разрешить управлять всем', icon: SVG.gear, fn: () => net('PATCH', `/rooms/${r.id}`, {open: !r.open}).then(() => toast(r.open ? 'Теперь управляешь только ты' : 'Теперь переключать треки могут все')).catch(e => toast(e.message, true))},
      ], b.right, b.bottom + 6);
    }
  }
  function memberMenu(id, el) {
    const r = A.room, m = r.members.find(x => x.id === id); if (!m) return;
    const b = el.getBoundingClientRect();
    popMenu([
      {label: 'Профиль', icon: SVG.user, fn: () => openProfile(id)},
      {label: 'Сделать хозяином', icon: SVG.crown, fn: () => net('PATCH', `/rooms/${r.id}`, {host: id}).then(() => toast(`${m.name} теперь хозяин комнаты`)).catch(e => toast(e.message, true))},
      {label: 'Удалить из комнаты', icon: SVG.x, fn: () => net('PATCH', `/rooms/${r.id}`, {kick: id}).catch(e => toast(e.message, true))},
    ], b.right, b.bottom + 6);
  }

  /* ---------- статус «Слушает…» для друзей ---------- */
  let presT = null, presLast = 0, presKey = '';
  function presence(now) {
    if (!logged()) return;
    clearTimeout(presT);
    const run = () => {
      const t = S.cur, playing = !!t && !audio.paused;
      const key = (t ? t.id : '') + '|' + playing;
      if (key === presKey && !now) return;
      presKey = key; presLast = Date.now();
      net('POST', '/presence', {track: t ? strip(t) : null, playing}).catch(() => {});
    };
    const wait = Math.max(0, 3000 - (Date.now() - presLast));
    if (now || !wait) run(); else presT = setTimeout(run, wait);
  }

  /* ---------- настройки → «Аккаунт и друзья» ---------- */
  function settingsHtml() {
    const i = A.info;
    if (!i) return '<div class="set-row"><div class="lbl"><b>Загрузка…</b></div></div>';
    const me = logged() ? A.me : null, h = i.host;
    const connTxt = !me ? '' : A.conn === 'on' ? '<span class="dstat ok"><i></i>Подключено</span>' : '<span class="dstat wait"><i></i>Подключаюсь…</span>';
    return `<div class="acc-set">
      <div class="set-row"><div class="lbl"><b>Аккаунт</b><span>${me ? `Вход выполнен как @${esc(me.login)}` : 'Нужен для профиля, друзей и совместного прослушивания'}</span></div>
        <div class="ctl">${me ? `<span class="vkuser">${av(me, 'xs')}${esc(me.name)}</span><button class="ghost" data-acc="profile">Профиль</button><button class="ghost" data-acc="password">Сменить пароль</button><button class="ghost" data-acc="logout">Выйти</button>`
          : '<button class="btn" data-acc="login">Войти</button><button class="ghost" data-acc="register">Создать аккаунт</button>'}</div></div>
      <div class="set-row"><div class="lbl"><b>Сервер</b><span>Где хранятся аккаунты и комнаты. У тебя и у друзей должен быть указан один и тот же сервер</span></div>
        <div class="ctl">${connTxt}<span class="mono">${esc(i.server.replace(/^https?:\/\//, ''))}</span><button class="ghost" data-acc="server">Изменить</button></div></div>
      <div class="set-row"><div class="lbl"><b>Сервер на этом компьютере</b><span>${h.error ? `<span class="bad-t">${esc(h.error)}</span>` : h.on ? `Запущен на порту ${h.port}` : 'Выключен — Sonora подключается только к внешнему серверу'}</span></div>
        <div class="ctl"><button class="toggle${h.enabled ? ' on' : ''}" data-acc="host"></button></div></div>
      <div class="set-row" style="${h.enabled ? '' : 'opacity:.45;pointer-events:none'}"><div class="lbl"><b>Пускать друзей по сети</b><span>Друзья из той же Wi-Fi/локальной сети (или через VPN вроде Radmin/ZeroTier) смогут подключиться к твоему серверу. Windows может спросить разрешение брандмауэра</span></div>
        <div class="ctl"><button class="toggle${h.share ? ' on' : ''}" data-acc="share"></button></div></div>
      ${h.on && h.share ? `<div class="set-row"><div class="lbl"><b>Адрес для друзей</b><span>Друзья вводят его в «Сервер → Изменить» на экране входа</span></div>
        <div class="ctl acc-addrs">${h.addrs.length ? h.addrs.map(a => `<button class="code-chip" data-copy="${esc(a)}" title="Скопировать">${esc(a.replace(/^http:\/\//, ''))}${SVG.copy}</button>`).join('') : '<span class="muted small">Сеть не найдена</span>'}</div></div>` : ''}
      <div class="set-row"><div class="lbl"><b>Порт сервера</b><span>Меняй, только если 8787 занят</span></div>
        <div class="ctl"><input class="field" style="width:110px" data-acc-port value="${h.port}" inputmode="numeric"></div></div>
    </div>`;
  }
  async function settingsAction(act) {
    if (act === 'login' || act === 'register') return showAuth(act);
    if (act === 'profile') return openProfile(A.me.id);
    if (act === 'logout') return logout();
    if (act === 'server') return serverDialog();
    if (act === 'password') return passwordDialog();
    if (act === 'host' || act === 'share') {
      const patch = act === 'host' ? {accHost: !A.info.host.enabled} : {accShare: !A.info.host.share};
      try { A.info = await api('accHostApply', patch); renderSettings(true); if (A.info.host.error) toast(A.info.host.error, true); } catch (e) { toast(e.message, true); }
    }
  }
  function passwordDialog() {
    modal(`<h3>Сменить пароль</h3>
      <label class="af"><span>Текущий пароль</span><input class="field" type="password" id="pwOld" style="width:100%"></label>
      <label class="af"><span>Новый пароль</span><input class="field" type="password" id="pwNew" style="width:100%" placeholder="не меньше 6 символов"></label>
      <div class="row"><button class="ghost" id="pwNo">Отмена</button><button class="btn" id="pwOk">Сменить</button></div>`, box => {
      box.querySelector('#pwOld').focus();
      box.querySelector('#pwNo').onclick = closeModal;
      box.querySelector('#pwOk').onclick = async () => {
        try { await net('POST', '/me/password', {old: box.querySelector('#pwOld').value, password: box.querySelector('#pwNew').value}); closeModal(); toast('Пароль изменён. Другие устройства вышли из аккаунта'); }
        catch (e) { toast(e.message, true); }
      };
    });
  }

  /* ---------- общие обработчики кликов ---------- */
  document.addEventListener('click', e => {
    const t = e.target;
    const acc = t.closest('[data-acc]'); if (acc) { e.stopPropagation(); return settingsAction(acc.dataset.acc); }
    const cp = t.closest('[data-copy]'); if (cp) { navigator.clipboard.writeText(cp.dataset.copy).then(() => toast('Скопировано')).catch(() => toast(cp.dataset.copy)); return; }
    const ft = t.closest('[data-ftab]'); if (ft) { A.tab = ft.dataset.ftab; if (S.view !== 'friends') show('friends'); else renderFriends(); return; }
    const fa = t.closest('[data-fa]'); if (fa) return friendAction(fa.dataset.fa, fa.closest('[data-uid]').dataset.uid, fa);
    const us = t.closest('[data-user]'); if (us) return openProfile(us.dataset.user);
    const pf = t.closest('[data-pf]'); if (pf) return profileAction(pf.dataset.pf, pf);
    const sc = t.closest('[data-sc]'); if (sc && A.profile) { const list = A.profile.showcase; playList(list, +sc.dataset.sc, {title: `Любимое — ${A.profile.name}`}); return; }
    const rm = t.closest('[data-rm]'); if (rm) return roomAction(rm.dataset.rm, rm);
    const mm = t.closest('[data-mm]'); if (mm) return memberMenu(mm.dataset.mm, mm);
    const mt = t.closest('[data-mt]'); if (mt && A.room) { const m = (A.room.chat || []).find(x => x.id === mt.dataset.mt); if (m && m.track) { playList([m.track], 0, {title: `Из чата «${A.room.name}»`}); } }
  });
  document.addEventListener('change', e => {
    const p = e.target.closest('[data-acc-port]'); if (!p) return;
    const v = Math.round(+p.value);
    if (!(v >= 1024 && v <= 65535)) { toast('Порт — число от 1024 до 65535', true); p.value = A.info.host.port; return; }
    api('accHostApply', {accPort: v}).then(async i => {
      A.info = i;
      if (/127\.0\.0\.1|localhost/.test(i.server)) A.info = await api('accSetServer', `http://127.0.0.1:${v}`);
      renderSettings(true); toast(i.host.error || 'Сервер перезапущен на порту ' + v, !!i.host.error);
    }).catch(err => toast(err.message, true));
  });

  /* ---------- связь с app.js ---------- */
  // ИСПРАВЛЕНО: кнопка аккаунта и события сервера подключаются сразу при загрузке скрипта,
  // а не в самом конце запуска приложения (раньше любая ошибка/задержка при старте оставляла кнопку «мёртвой»).
  $('#accChip').onclick = e => { accMenu(e).catch(err => { console.error('[Sonora] accMenu', err); toast('Аккаунт: ' + (err && err.message || err), true); }); };
  $('#roomPill').onclick = () => show('room');
  window.sd.on('social', onEvent);
  let booted = false;
  window.Social = {
    async boot() {
      if (booted) return; booted = true;
      $$('nav button').forEach(b => { if (!b.title) b.title = b.querySelector('span')?.textContent || ''; }); // подсказки для режима «только иконки»
      const ok = await refreshInfo();
      if (logged()) { loadFriends(); loadRoom(); presence(true); }
      else if (ok && !(S.set && S.set.accSkip)) showAuth('login');
      else if (!ok) toast('Не удалось получить данные аккаунта — нажми на кнопку справа сверху, чтобы повторить', true);
      renderAll();
    },
    onShow(view) {
      if (view === 'friends') { renderFriends(); loadFriends(); }
      if (view === 'room') renderRoom();
      if (view === 'profile') { renderProfile(); loadProfile(); }
      if (view === 'settings') refreshInfo(true);
    },
    onTrack(t, auto) {
      presence();
      if (!A.room || quiet()) return;
      R.ignorePauseUntil = Date.now() + 2500;
      if (auto && !isHost()) return; // автопереход у гостей — ждём хозяина, чтобы не разъехаться
      if (!canControl()) return deny();
      broadcast(false, true);
    },
    onQueue() {
      if (!A.room) return;
      if (quiet()) { R.qsig = sig(S.queue); return; }
      if (sig(S.queue) !== R.qsig && canControl()) broadcast(true);
    },
    settingsHtml,
    openProfile,
  };
})();
