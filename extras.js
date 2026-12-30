'use strict';
/* Sonora — скачивание любых треков (MP3 + теги + обложка), сохранение обложек и тексты песен (LRCLIB, Genius). */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

module.exports = function install(ctx) {
  const {H, net, shell, getSettings, downloadDir, downloads, pushDownloads, safeName, getTrack, sc, SCError, DATA, UA} = ctx;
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
  function imgExt(b) {
    if (b[0] === 0x89 && b[1] === 0x50) return '.png';
    if (b[0] === 0x47 && b[1] === 0x49) return '.gif';
    if (b.slice(8, 12).toString() === 'WEBP') return '.webp';
    return '.jpg';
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

  function targetFile(t, ext) {
    const dir = downloadDir(); fs.mkdirSync(dir, {recursive: true});
    const s = getSettings();
    const base = safeName((s.fileTemplate || '{artist} - {title}')
      .replace(/\{artist\}/g, t.artist || '').replace(/\{title\}/g, t.title || '')
      .replace(/\{genre\}/g, t.genre || '').replace(/\{id\}/g, t.id || ''));
    let file = path.join(dir, base + ext), n = 2;
    while (fs.existsSync(file)) file = path.join(dir, `${base} (${n++})${ext}`);
    return file;
  }
  function finish(d, file) {
    d.state = 'done'; d.file = path.basename(file); d.path = file; d.done = d.total = d.total || 1;
    if (getSettings().openAfterDownload) shell.showItemInFolder(file);
  }

  /* ---------- ID3v2.3: название, исполнитель, альбом, обложка ---------- */
  function syncsafe(n) { return Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]); }
  function frame(id, body) {
    const h = Buffer.alloc(10); h.write(id, 0, 'latin1'); h.writeUInt32BE(body.length, 4);
    return Buffer.concat([h, body]);
  }
  function textFrame(id, s) {
    // кодировка 1 = UTF-16 с BOM — так кириллицу понимает и проводник Windows, и любые плееры
    const b = Buffer.from('\uFEFF' + String(s), 'utf16le');
    return frame(id, Buffer.concat([Buffer.from([1]), b]));
  }
  function id3(t, cover) {
    const fr = [];
    if (t.title) fr.push(textFrame('TIT2', t.title));
    if (t.artist) fr.push(textFrame('TPE1', t.artist));
    if (t.album) fr.push(textFrame('TALB', t.album));
    if (t.genre) fr.push(textFrame('TCON', t.genre));
    if (t.url) fr.push(frame('WXXX', Buffer.concat([Buffer.from([0, 0]), Buffer.from(t.url, 'latin1')])));
    if (cover && cover.length) {
      const mime = imgExt(cover) === '.png' ? 'image/png' : 'image/jpeg';
      fr.push(frame('APIC', Buffer.concat([Buffer.from([0]), Buffer.from(mime + '\0', 'latin1'), Buffer.from([3, 0]), cover])));
    }
    const body = Buffer.concat(fr);
    return Buffer.concat([Buffer.from('ID3'), Buffer.from([3, 0, 0]), syncsafe(body.length), body]);
  }
  // убираем родной ID3v2 из начала потока, чтобы не было двух тегов
  function stripId3(b) {
    let o = 0;
    while (b.length - o > 10 && b.slice(o, o + 3).toString('latin1') === 'ID3') {
      const sz = ((b[o + 6] & 0x7f) << 21) | ((b[o + 7] & 0x7f) << 14) | ((b[o + 8] & 0x7f) << 7) | (b[o + 9] & 0x7f);
      o += 10 + sz + (b[o + 5] & 0x10 ? 10 : 0);
    }
    return o ? b.subarray(o) : b;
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
    const out = new Array(pl.segs.length);
    let next = 0;
    const worker = async () => {
      while (next < pl.segs.length) {
        const i = next++, s = pl.segs[i];
        let buf = null;
        for (let a = 0; a < 3 && !buf; a++) { try { buf = await get(s.url, {timeout: 45000}); } catch (e) { if (a === 2) throw e; } }
        if (s.key && s.key.method === 'AES-128') {
          const iv = s.key.iv || (() => { const b = Buffer.alloc(16); b.writeUInt32BE(s.n >>> 0, 12); return b; })();
          const dc = crypto.createDecipheriv('aes-128-cbc', await keyFor(s.key), iv);
          buf = Buffer.concat([dc.update(buf), dc.final()]);
        } else if (s.key) throw new SCError('Этот поток защищён — скачать его нельзя.');
        out[i] = buf; d.done++; pushDownloads();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    const init = pl.map ? await get(pl.map) : null;
    return {data: Buffer.concat(init ? [init, ...out] : out), fmp4: !!init};
  }

  // MPEG-TS → чистый аудиопоток (MP3 или AAC/ADTS), без ffmpeg
  function demuxTs(b) {
    let pmt = -1, audio = -1, type = 0;
    const parts = [];
    let pes = null;
    const flush = () => {
      if (!pes || !pes.length) return;
      const p = Buffer.concat(pes); pes = null;
      if (p[0] !== 0 || p[1] !== 0 || p[2] !== 1) return;
      parts.push(p.subarray(9 + p[8]));
    };
    for (let o = 0; o + 188 <= b.length; o += 188) {
      if (b[o] !== 0x47) { const n = b.indexOf(0x47, o + 1); if (n < 0) break; o = n - 188; continue; }
      const pusi = b[o + 1] & 0x40, pid = ((b[o + 1] & 0x1f) << 8) | b[o + 2], afc = (b[o + 3] >> 4) & 3;
      let p = o + 4;
      if (afc === 2) continue;
      if (afc === 3) p += 1 + b[p];
      if (p >= o + 188) continue;
      const pay = b.subarray(p, o + 188);
      if (pid === 0 && pusi) {
        const t = pay.subarray(1 + pay[0]);
        const len = ((t[1] & 0x0f) << 8) | t[2];
        for (let i = 8; i + 4 <= 3 + len - 4; i += 4) { const prog = (t[i] << 8) | t[i + 1]; if (prog) { pmt = ((t[i + 2] & 0x1f) << 8) | t[i + 3]; break; } }
      } else if (pid === pmt && pusi && audio < 0) {
        const t = pay.subarray(1 + pay[0]);
        const len = ((t[1] & 0x0f) << 8) | t[2], pil = ((t[10] & 0x0f) << 8) | t[11];
        for (let i = 12 + pil; i + 5 <= 3 + len - 4;) {
          const st = t[i], epid = ((t[i + 1] & 0x1f) << 8) | t[i + 2], el = ((t[i + 3] & 0x0f) << 8) | t[i + 4];
          if ([0x03, 0x04, 0x0f, 0x11].includes(st)) { audio = epid; type = st; break; }
          i += 5 + el;
        }
      } else if (pid === audio) {
        if (pusi) { flush(); pes = [pay]; } else if (pes) pes.push(pay);
      }
    }
    flush();
    if (audio < 0 || !parts.length) throw new SCError('Не удалось разобрать аудиопоток.');
    return {data: Buffer.concat(parts), ext: type === 0x03 || type === 0x04 ? '.mp3' : '.aac'};
  }
  function sniff(b) {
    if (b[0] === 0x47 && b[188] === 0x47) return 'ts';
    if (b.slice(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) return 'mp3';
    if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return 'aac';
    if (b.slice(4, 8).toString('latin1') === 'ftyp' || b.slice(4, 8).toString('latin1') === 'styp') return 'm4a';
    if (b.slice(0, 4).toString('latin1') === 'OggS') return 'ogg';
    return 'mp3';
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
        if (/audio|octet/.test(r.headers.get('content-type') || '') && sniff(head) === 'mp3') return {url: mp3, hls: false};
      } catch (e) { /* нет — значит HLS */ }
    }
    return {url: s.url, hls: true};
  }

  async function runAudio(d, t) {
    try {
      if (t.source === 'local') {
        if (!t.path || !fs.existsSync(t.path)) throw new SCError('Файл не найден на диске.');
        const file = targetFile(t, path.extname(t.path) || '.mp3');
        d.total = fs.statSync(t.path).size; pushDownloads();
        await fs.promises.copyFile(t.path, file);
        return finish(d, file);
      }
      const src = t.source === 'vk' ? await vkSource(t) : await scSource(t.id);
      let data, kind;
      if (src.hls) {
        const r = await hlsFetch(src.url, d);
        kind = r.fmp4 ? 'm4a' : sniff(r.data);
        data = r.data;
        if (kind === 'ts') { const x = demuxTs(data); data = x.data; kind = x.ext.slice(1); }
      } else {
        const r = await get(src.url, {as: 'res', timeout: 180000});
        d.total = +(r.headers.get('content-length') || 0);
        const chunks = [], reader = r.body.getReader();
        for (;;) { const {done, value} = await reader.read(); if (done) break; chunks.push(Buffer.from(value)); d.done += value.length; pushDownloads(); }
        data = Buffer.concat(chunks); kind = sniff(data);
      }
      if (kind === 'ogg') kind = 'opus';
      if (kind !== 'mp3') d.note = 'У источника нет MP3 — сохранено в ' + kind.toUpperCase();
      const file = targetFile(t, '.' + kind);
      if (kind === 'mp3') {
        const cover = await fetchCover(t.artwork).catch(() => null);
        data = Buffer.concat([id3(t, cover), stripId3(data)]);
      }
      await fs.promises.writeFile(file + '.part', data);
      fs.renameSync(file + '.part', file);
      finish(d, file);
    } catch (e) {
      d.state = 'error'; d.error = e instanceof SCError ? e.message : 'Ошибка загрузки: ' + e.message;
    }
    pushDownloads();
  }
  async function runCover(d, t) {
    try {
      const b = await fetchCover(t.artwork);
      if (!b) throw new SCError('У этого трека нет обложки.');
      const file = targetFile(t, imgExt(b));
      await fs.promises.writeFile(file, b);
      d.total = d.done = b.length;
      finish(d, file);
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

  /* ---------- тексты песен ---------- */
  const LYR = path.join(DATA, 'lyrics');
  const LRC_UA = {'User-Agent': 'Sonora/1.0 (desktop music player)'};
  // Пометки, которые не меняют слова песни. Всё остальное в скобках (Remix, Part 2…) — это уже другая песня.
  const NOISE = /prod|official|video|audio|lyric|visuali[sz]er|remaster|\bmv\b|\bclip\b|клип|премьера|\bhd\b|\bhq\b|explicit|free\s*d(?:own)?l|out now|\blive\b|acoustic|акустик|slowed|sped\s*up|speed\s*up|reverb|nightcore|original mix|radio edit|(?:album|single) version|текст|альбом/i;
  const VERSION = /remix|\bmix\b|\bedit\b|flip|bootleg|mash\s*-?up|cover|instrumental|karaoke|\bpart\b|\bpt\b|ремикс|кавер|минус|караоке|инструментал|часть/i;
  function cleanTitle(s) {
    return String(s || '')
      .replace(/\[([^\]]*)\]/g, (m, x) => VERSION.test(x) && !/original mix|radio edit/i.test(x) ? ` ${x} ` : ' ')
      .replace(/\(([^)]*)\)/g, (m, x) => NOISE.test(x) && !(VERSION.test(x) && !/original mix|radio edit/i.test(x)) ? ' ' : m)
      .replace(/\s+[|│].*$/, '')
      .replace(/\s+(?:prod\.?|produced by)\s.*$/i, '')
      .replace(/\s+[-–—]\s+(?:\d{4}\s+)?(?:remaster(?:ed)?|live|radio edit|single version|album version)\b.*$/i, '')
      .replace(/\s+[-–—+]?\s*(?:slowed|sped\s*up|speed\s*up|nightcore)(?:\s*(?:\+|&|and|n)?\s*reverb)?\s*$/i, '')
      .replace(/\s+/g, ' ').trim();
  }
  const queryArtist = s => noFeat(s).replace(/[\s_-]+(?:official|topic|vevo)\s*$/i, '');
  const noFeat = s => String(s || '')
    .replace(/\s*[([]\s*(?:feat\.?|ft\.?|featuring|при уч\.?)\s[^)\]]*[)\]]/gi, '')
    .replace(/\s+(?:feat\.?|ft\.?|featuring|при уч\.?)\s.*$/gi, '').replace(/\s+/g, ' ').trim();
  const TR = {а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'};
  const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[а-я]/g, c => TR[c]).normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
  function titleKeys(s) {
    const c = noFeat(cleanTitle(s)), out = [norm(c)];
    // «Группа крови (Blood Type)» — перевод названия в скобках не считается отличием
    if (/[а-яё]/i.test(c)) out.push(norm(c.replace(/\(([^)]*)\)/g, (m, x) => /[а-яё\d]/i.test(x) || VERSION.test(x) ? m : ' ')));
    return out.filter(Boolean);
  }
  function artistKeys(s) {
    const out = new Set(), raw = String(s || '');
    const add = x => {
      x = x.trim().replace(/^the\s+/i, '');
      out.add(norm(x)); out.add(norm(x.replace(/[\s_-]+(?:official|music|topic|vevo)\s*$/i, '').replace(/vevo$/i, '')));
    };
    const base = raw.replace(/\([^)]*\)/g, ' ');
    for (const v of [raw, base, ...[...raw.matchAll(/\(([^)]*)\)/g)].map(m => m[1])]) {
      add(v); v.split(/\s*[,;&/+]\s*|\s+(?:x|х|и|and|feat\.?|ft\.?|featuring)\s+/i).forEach(add);
    }
    out.delete('');
    return out;
  }
  // точное совпадение: и название, и хотя бы один исполнитель
  function exact(c, title, artist) {
    const a = titleKeys(c.t), b = titleKeys(title);
    if (!a.some(x => b.includes(x))) return false;
    const mine = artistKeys(c.a);
    return [...artistKeys(artist)].some(x => mine.has(x));
  }
  function candidates(t) {
    const out = [], add = (a, ti) => { a = cleanTitle(a); ti = noFeat(cleanTitle(ti)); if (a && ti && !out.some(c => c.a === a && c.t === ti)) out.push({a, t: ti}); };
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(cleanTitle(t.title));
    if (m) add(m[1], m[2]);
    add(t.artist, t.title);
    if (m) add(m[2], m[1]);
    return out;
  }
  function parseLrc(s) {
    const out = [];
    for (const line of String(s || '').split(/\r?\n/)) {
      const tags = [...line.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
      if (!tags.length) continue;
      const text = line.replace(/\[[^\]]*\]/g, '').trim();
      for (const g of tags) out.push({t: Math.round((+g[1] * 60 + parseFloat(g[2].replace(':', '.'))) * 1000), l: text});
    }
    return out.sort((a, b) => a.t - b.t);
  }
  const unLrc = s => parseLrc(s).map(x => x.l).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  function fromLrc(r, dur) {
    if (!r) return null;
    // подсветка строк верна, только если длительность записи совпадает с треком
    const timed = r.syncedLyrics && (!dur || Math.abs((r.duration || 0) - dur) <= 3);
    return {source: 'LRCLIB', synced: timed ? parseLrc(r.syncedLyrics) : [], plain: r.plainLyrics || unLrc(r.syncedLyrics), title: r.trackName, artist: r.artistName, url: ''};
  }
  function pickLrc(list, dur) {
    const score = r => { const d = dur ? Math.abs((r.duration || 0) - dur) : 0; return (r.syncedLyrics && d <= 3 ? 1000 : 0) - d; };
    return (list || []).filter(r => r && (r.plainLyrics || r.syncedLyrics)).sort((a, b) => score(b) - score(a))[0] || null;
  }

  // Учёт ошибок: «нет интернета» говорим, только если НИ ОДИН сервис не ответил вообще.
  // Ответ с кодом ошибки (403, 404, 500…) — это не проблема интернета, а «не нашлось / сервис закрыт».
  function probe() { return {answered: false, netErr: null}; }
  async function safeGet(pr, url, opts, tries = 2) {
    for (let k = 0; k < tries; k++) {
      try { const r = await get(url, opts); pr.answered = true; return r; }
      catch (e) {
        if (e.status) { pr.answered = true; return null; }
        pr.netErr = e;
      }
    }
    return null;
  }

  async function lrclib(t, q, pr) {
    const dur = Math.round((t.duration || 0) / 1000), base = 'https://lrclib.net/api/';
    const json = u => safeGet(pr, base + u, {as: 'json', headers: LRC_UA, timeout: 20000});
    if (q) return fromLrc(pickLrc(await json('search?q=' + encodeURIComponent(q)), dur), dur);
    let plain = null;
    for (const c of candidates(t)) {
      const lists = await Promise.all([
        json(`search?track_name=${encodeURIComponent(c.t)}&artist_name=${encodeURIComponent(queryArtist(c.a))}`),
        json('search?q=' + encodeURIComponent(queryArtist(c.a) + ' ' + c.t)),
      ]);
      const r = fromLrc(pickLrc(lists.flatMap(x => x || []).filter(x => exact(c, x.trackName, x.artistName)), dur), dur);
      if (r && r.synced.length) return r;
      if (r && !plain) plain = r;
    }
    return plain;
  }

  // Genius отдаёт текст без таймингов — показываем его обычным текстом
  function divBlock(html, start) {
    const re = /<div\b|<\/div>/gi; re.lastIndex = start; let depth = 0, m;
    while ((m = re.exec(html))) { depth += m[0][1] === '/' ? -1 : 1; if (!depth) return [start, re.lastIndex]; }
    return [start, html.length];
  }
  const ENT = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
  const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m);
  function geniusText(html) {
    const parts = [];
    let i = 0;
    while ((i = html.indexOf('data-lyrics-container="true"', i)) >= 0) {
      const s = html.lastIndexOf('<div', i), [a, b] = divBlock(html, s);
      let inner = html.slice(html.indexOf('>', i) + 1, b - 6);
      for (let k; (k = inner.search(/<div[^>]*data-exclude-from-selection/i)) >= 0;) { const [x, y] = divBlock(inner, k); inner = inner.slice(0, x) + inner.slice(y); }
      parts.push(inner); i = b;
    }
    return decode(parts.join('\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trim();
  }
  const GENIUS_H = {Accept: 'application/json, text/plain, */*', Referer: 'https://genius.com/', 'Accept-Language': 'en-US,en;q=0.9,ru;q=0.8'};
  async function genius(t, q, pr) {
    const cands = candidates(t), c = cands[0];
    if (!q && !c) return null;
    const r = await safeGet(pr, 'https://genius.com/api/search/multi?per_page=5&q=' + encodeURIComponent(q || `${queryArtist(c.a)} ${c.t}`), {as: 'json', headers: GENIUS_H, timeout: 15000}, 1);
    if (!r) return null;
    const hits = ((((r.response || {}).sections || []).find(s => s.type === 'song') || {}).hits || []).map(h => h.result).filter(Boolean);
    const song = q ? hits[0] : hits.find(h => cands.some(k => exact(k, h.title, h.artist_names || (h.primary_artist || {}).name)));
    if (!song || !song.url) return null;
    const html = await safeGet(pr, song.url, {as: 'text', headers: {Referer: 'https://genius.com/'}, timeout: 20000}, 1);
    const text = html ? geniusText(html) : '';
    return text ? {source: 'Genius', synced: [], plain: text, title: song.title, artist: song.artist_names || '', url: song.url} : null;
  }

  const has = r => r && ((r.synced && r.synced.length) || r.plain);
  H.lyrics = async ({track: t, q} = {}) => {
    if (!t) return null;
    const key = path.join(LYR, crypto.createHash('sha1').update(q ? 'v2q:' + q + '|' + Math.round((t.duration || 0) / 1000) : `v2|${t.artist}|${t.title}|${Math.round((t.duration || 0) / 1000)}`).digest('hex') + '.json');
    try { const c = JSON.parse(fs.readFileSync(key, 'utf8')); if (has(c)) return c; } catch (e) { /* нет в кэше */ }
    const pr = probe();
    let res = null;
    for (const src of [lrclib, genius]) {
      try { const r = await src(t, q, pr); if (has(r)) { res = r; break; } } catch (e) { /* следующий источник */ }
    }
    if (res) { try { fs.mkdirSync(LYR, {recursive: true}); fs.writeFileSync(key, JSON.stringify(res)); } catch (e) { /* кэш необязателен */ } return res; }
    if (!pr.answered && pr.netErr) throw new SCError('Сервисы текстов не отвечают — проверь интернет или VPN и попробуй ещё раз.');
    return null; // сервисы ответили, но текста нет — покажем поиск вручную
  };
};
