'use strict';
/* Sonora — скачивание любых треков (MP3 + теги + обложка), сохранение обложек и тексты песен (LRCLIB, Genius). */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const {exportFile} = require('./native');

module.exports = function install(ctx) {
  const {H, net, shell, getSettings, downloadDir, downloads, pushDownloads, getTrack, sc, SCError, UA} = ctx;
  const BROWSER = {'User-Agent': UA, Accept: '*/*'};

  async function get(url, {headers = {}, timeout = 30000, as = 'buf'} = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const r = await net.fetch(url, {headers: Object.assign({}, BROWSER, headers), signal: ctrl.signal});
      if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
      if (as === 'res') return r;
      if (as === 'text') return await r.text();
      if (as === 'json') return await r.json();
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (e.status) throw e;
      throw new SCError(e.name === 'AbortError' ? 'Сервер не ответил вовремя.' : 'Нет соединения с интернетом.');
    } finally { clearTimeout(t); }
  }

  /* ---------- обложки ---------- */
  // самая большая доступная версия обложки
  function coverVariants(url) {
    const u = String(url || '');
    if (/sndcdn\.com/.test(u)) return [u.replace(/-(t\d+x\d+|large|crop|t500x500)\./, '-original.'), u.replace(/-(t\d+x\d+|large|crop)\./, '-t500x500.'), u];
    if (/userapi\.com|vkuserphoto|vk\.(com|me)/.test(u)) return [u.replace(/size=\d+x\d+/, 'size=1200x1200'), u];
    return [u];
  }
  function localCover(url) {
    const m = /^sonora:\/\/media\/([^.?]+)/.exec(url || '');
    if (!m) return null;
    const p = Buffer.from(m[1], 'base64url').toString('utf8');
    try { return fs.readFileSync(p); } catch (e) { return null; }
  }
  async function fetchCover(url) {
    if (!url) return null;
    if (/^data:image\//.test(url)) return Buffer.from(url.split(',')[1] || '', 'base64');
    const loc = localCover(url); if (loc) return loc;
    for (const v of [...new Set(coverVariants(url))]) {
      try { const b = await get(v, {timeout: 20000}); if (b.length > 500) return b; } catch (e) { /* следующий размер */ }
    }
    return null;
  }

  function writeMedia(t, kind, parts, {cover,ext,progress} = {}) {
    return exportFile(downloadDir(), {track:t, template:getSettings().fileTemplate, kind, ext}, parts, cover, progress);
  }
  function finish(d, file) {
    d.state = 'done'; d.file = path.basename(file); d.path = file; d.done = d.total = d.total || 1;
    if (getSettings().openAfterDownload) shell.showItemInFolder(file);
  }

  /* ---------- HLS: плейлист, расшифровка AES-128, склейка ---------- */
  function parseM3u8(text, base) {
    const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const variants = [], segs = [];
    let key = null, map = null, seq = 0, bw = 0;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith('#EXT-X-STREAM-INF')) { bw = +((/BANDWIDTH=(\d+)/.exec(l) || [])[1] || 0); variants.push({bw, url: new URL(lines[i + 1], base).href}); i++; continue; }
      if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) seq = +l.split(':')[1] || 0;
      else if (l.startsWith('#EXT-X-KEY:')) {
        const method = (/METHOD=([^,]+)/.exec(l) || [])[1] || 'NONE';
        const uri = (/URI="([^"]+)"/.exec(l) || [])[1];
        const iv = (/IV=0x([0-9a-f]+)/i.exec(l) || [])[1];
        key = method === 'NONE' ? null : {method, url: uri ? new URL(uri, base).href : '', iv: iv ? Buffer.from(iv.padStart(32, '0'), 'hex') : null};
      } else if (l.startsWith('#EXT-X-MAP:')) {
        const uri = (/URI="([^"]+)"/.exec(l) || [])[1]; if (uri) map = new URL(uri, base).href;
      } else if (!l.startsWith('#')) segs.push({url: new URL(l, base).href, key, n: seq + segs.length});
    }
    return {variants, segs, map};
  }
  async function hlsFetch(url, d) {
    let pl = parseM3u8(await get(url, {as: 'text'}), url);
    if (!pl.segs.length && pl.variants.length) {
      const best = pl.variants.sort((a, b) => b.bw - a.bw)[0];
      pl = parseM3u8(await get(best.url, {as: 'text'}), best.url);
    }
    if (!pl.segs.length) throw new SCError('Поток пустой — скачать не получилось.');
    const keys = new Map();
    const keyFor = async k => { if (!keys.has(k.url)) keys.set(k.url, await get(k.url)); return keys.get(k.url); };
    d.unit = 'seg'; d.total = pl.segs.length; d.done = 0; pushDownloads();
    const segment = async s => {
        let buf = null;
        for (let a = 0; a < 3 && !buf; a++) { try { buf = await get(s.url, {timeout: 45000}); } catch (e) { if (a === 2) throw e; } }
        if (s.key && s.key.method === 'AES-128') {
          const iv = s.key.iv || (() => { const b = Buffer.alloc(16); b.writeUInt32BE(s.n >>> 0, 12); return b; })();
          const dc = crypto.createDecipheriv('aes-128-cbc', await keyFor(s.key), iv);
          buf = Buffer.concat([dc.update(buf), dc.final()]);
        } else if (s.key) throw new SCError('Этот поток защищён — скачать его нельзя.');
        d.done++; pushDownloads();
        return buf;
    };
    async function* parts() {
      if (pl.map) yield await get(pl.map);
      // Retain at most one group of four segments, in playback order.
      for (let i=0; i<pl.segs.length; i+=4) {
        yield* await Promise.all(pl.segs.slice(i,i+4).map(segment));
      }
    }
    return {parts:parts(), fmp4:!!pl.map};
  }

  /* ---------- откуда брать звук ---------- */
  async function scSource(id) {
    const t = await getTrack(id);
    const codes = ((t.media || {}).transcodings || []).filter(c => c.url && c.format && !c.snipped);
    const rank = c => {
      const mime = c.format.mime_type || '', prog = c.format.protocol === 'progressive';
      if (mime.includes('mpeg')) return prog ? 0 : 1;
      if (mime.includes('mp4') || mime.includes('aac')) return prog ? 2 : 3;
      return 9;
    };
    for (const c of codes.sort((a, b) => rank(a) - rank(b)).filter(c => rank(c) < 9)) {
      try {
        const r = await sc(c.url, {track_authorization: t.track_authorization || ''}, true);
        if (r && r.url) return {url: r.url, hls: c.format.protocol === 'hls'};
      } catch (e) { /* следующий вариант */ }
    }
    if (((t.media || {}).transcodings || []).some(c => c.snipped)) throw new SCError('SoundCloud отдаёт только 30-секундное превью этого трека.');
    throw new SCError('SoundCloud не отдал поток этого трека (ограничение региона или автора).');
  }
  async function vkSource(t) {
    const s = await H.vkStream(t.vkId || String(t.id).replace(/^vk/, ''));
    if (!s.hls) return {url: s.url, hls: false};
    // у многих треков рядом с HLS лежит цельный mp3 — пробуем его, иначе собираем из кусков
    const mp3 = s.url.replace(/\/[0-9a-f]+(\/audios)?\/([0-9a-f]+)\/index\.m3u8/, '$1/$2.mp3');
    if (mp3 !== s.url) {
      try {
        const r = await get(mp3, {as: 'res', timeout: 10000, headers: {Range: 'bytes=0-15'}});
        const head = Buffer.from(await r.arrayBuffer());
        if (/audio|octet/.test(r.headers.get('content-type') || '') && await ctx.native('mediaKind',Array.from(head.subarray(0,189))) === 'mp3') return {url: mp3, hls: false};
      } catch (e) { /* нет — значит HLS */ }
    }
    return {url: s.url, hls: true};
  }

  async function runAudio(d, t) {
    try {
      if (t.source === 'local') {
        if (!t.path || !fs.existsSync(t.path)) throw new SCError('Файл не найден на диске.');
        d.total = fs.statSync(t.path).size; pushDownloads();
        const result = await writeMedia(t,'copy',fs.createReadStream(t.path),{ext:path.extname(t.path) || '.mp3',
          progress:n=>{d.done+=n;pushDownloads();}});
        finish(d,result.path);
      } else {
        const src = t.source === 'vk' ? await vkSource(t) : await scSource(t.id);
        let parts, fmp4 = false, progress;
        if (src.hls) {
          ({parts,fmp4} = await hlsFetch(src.url,d));
        } else {
          const r = await get(src.url,{as:'res',timeout:180000});
          d.total = +(r.headers.get('content-length') || 0);
          parts = r.body;
          progress = n=>{d.done+=n;pushDownloads();};
        }
        const cover = fmp4 ? null : await fetchCover(t.artwork).catch(()=>null);
        const result = await writeMedia(t,fmp4 ? 'fmp4' : 'audio',parts,{cover,progress});
        if (result.ext !== 'mp3') d.note = 'У источника нет MP3 — сохранено в ' + result.ext.toUpperCase();
        finish(d,result.path);
      }
    } catch (e) {
      d.state = 'error'; d.error = e instanceof SCError ? e.message : 'Ошибка загрузки: ' + e.message;
    }
    pushDownloads();
  }
  async function runCover(d, t) {
    try {
      const b = await fetchCover(t.artwork);
      if (!b) throw new SCError('У этого трека нет обложки.');
      const result = await writeMedia(t,'cover',[b]);
      d.total = d.done = result.size;
      finish(d,result.path);
    } catch (e) {
      d.state = 'error'; d.error = e instanceof SCError ? e.message : 'Не удалось сохранить обложку: ' + e.message;
    }
    pushDownloads();
  }
  function job(t, kind) {
    const d = {id: crypto.randomBytes(5).toString('hex'), track: t.id, kind, title: (t.artist ? t.artist + ' — ' : '') + (t.title || '') + (kind === 'cover' ? ' · обложка' : ''),
      state: 'running', done: 0, total: 0, file: '', path: '', error: '', note: '', at: Date.now()};
    downloads.set(d.id, d); pushDownloads();
    return d;
  }
  H.saveTrack = (t) => { if (!t || !t.id) throw new SCError('Нет трека.'); const d = job(t, 'audio'); runAudio(d, t); return d; };
  H.saveCover = (t) => { if (!t || !t.id) throw new SCError('Нет трека.'); const d = job(t, 'cover'); runCover(d, t); return d; };

  const fold = value => String(value || '').replace(/[^\u0400-\u04ff]+/gu, part => part.normalize('NFKD').replace(/\p{M}/gu,''));
  H.lyrics = async arg => {
    try { return await ctx.native('provider',{name:'lyrics',arg}); }
    catch(e) { throw new SCError(e.message); }
  };
  // Electron supplies ICU normalization and the session's network transport.
  return async (op,args) => {
    if (op==='normalize') return args.map(c=>({a:fold(c.a),t:fold(c.t)}));
    const {source,urls}=args;
    const options=source==='lrclib'
      ? {as:'json',headers:{'User-Agent':'Sonora/1.0 (desktop music player)'},timeout:20000}
      : source==='index'
      ? {as:'json',headers:{Accept:'application/json, text/plain, */*',Referer:'https://genius.com/','Accept-Language':'en-US,en;q=0.9,ru;q=0.8'},timeout:15000}
      : {as:'text',headers:{Referer:'https://genius.com/'},timeout:20000};
    return Promise.all(urls.map(async url=>{
      try {
        const r=await get(url,options);
        if (source==='page') return {answered:true,value:r};
        const index=source==='index';
        const rows=index ? (r?.response?.sections?.find(s=>s.type==='song')?.hits || []).map(h=>h.result) : r;
        const value=(Array.isArray(rows) ? rows : []).filter(Boolean).map(row=>({
          ...row,matchTitle:fold(index ? row.title : row.trackName),
          matchArtist:fold(index ? row.artist_names || row.primary_artist?.name : row.artistName)
        }));
        return {answered:true,value};
      } catch(e) {return {answered:!!e.status};}
    }));
  };
};
