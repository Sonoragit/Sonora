//! Bounded readers for the tag formats used by the local library.
//! A truncated tag never invalidates the track itself.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
#[derive(Default)]
pub struct Tags {
    pub fields: V,
    pub cover: Vec<u8>,
    pub duration: u64,
    pub size: u64,
}
// ID3 encoding 0 in older Russian libraries is normally Windows-1251.
// The upper Cyrillic alphabet occupies the contiguous range C0..FF.
fn decode(encoding: u8, raw: &[u8]) -> String {
    match encoding {
        0 => {
            const SPECIAL: [char; 64] = [
                'Ђ', 'Ѓ', '‚', 'ѓ', '„', '…', '†', '‡', '€', '‰', 'Љ', '‹', 'Њ', 'Ќ', 'Ћ', 'Џ',
                'ђ', '‘', '’', '“', '”', '•', '–', '—', '�', '™', 'љ', '›', 'њ', 'ќ', 'ћ', 'џ',
                '\u{00a0}', 'Ў', 'ў', 'Ј', '¤', 'Ґ', '¦', '§', 'Ё', '©', 'Є', '«', '¬', '\u{00ad}',
                '®', 'Ї', '°', '±', 'І', 'і', 'ґ', 'µ', '¶', '·', 'ё', '№', 'є', '»', 'ј', 'Ѕ',
                'ѕ', 'ї',
            ];
            raw.iter()
                .map(|&x| match x {
                    0..=127 => char::from(x),
                    128..=191 => SPECIAL[(x - 128) as usize],
                    _ => char::from_u32('А' as u32 + u32::from(x - 192)).unwrap(),
                })
                .collect()
        }
        1 | 2 => {
            let big = encoding == 2 || raw.starts_with(&[0xfe, 0xff]);
            let words = raw.as_chunks::<2>().0.iter().map(|&b| {
                if big {
                    u16::from_be_bytes(b)
                } else {
                    u16::from_le_bytes(b)
                }
            });
            char::decode_utf16(words)
                .map(|c| c.unwrap_or(char::REPLACEMENT_CHARACTER))
                .collect()
        }
        _ => String::from_utf8_lossy(raw).into_owned(),
    }
}
fn be(b: &[u8]) -> usize {
    b.iter().fold(0, |n, &v| n << 8 | v as usize)
}
fn sync(b: &[u8]) -> usize {
    b.iter().fold(0, |n, &v| n << 7 | (v & 127) as usize)
}
fn unsync(b: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(b.len());
    for (i, &v) in b.iter().enumerate() {
        if v != 0 || i == 0 || b[i - 1] != 255 {
            out.push(v)
        }
    }
    out
}
fn block<'a>(b: &mut &'a [u8], len: usize) -> Option<&'a [u8]> {
    let (a, rest) = b.split_at_checked(len)?;
    *b = rest;
    Some(a)
}
fn le(b: &mut &[u8]) -> Option<usize> {
    Some(u32::from_le_bytes(block(b, 4)?.try_into().ok()?) as usize)
}
fn bytes(f: &mut File, pos: u64, len: usize) -> Option<Vec<u8>> {
    f.seek(SeekFrom::Start(pos)).ok()?;
    let mut out = Vec::new();
    f.take(len as u64).read_to_end(&mut out).ok()?;
    Some(out)
}
fn atoms(mut buf: &[u8]) -> impl Iterator<Item = (&[u8], &[u8])> {
    std::iter::from_fn(move || {
        let n = be(block(&mut buf, 4)?);
        let id = block(&mut buf, 4)?;
        let len = match n {
            0 => buf.len(),
            1 => be(block(&mut buf, 8)?).checked_sub(16)?,
            _ => n.checked_sub(8)?,
        };
        Some((id, block(&mut buf, len)?))
    })
}
impl Tags {
    fn field(&mut self, key: &str, v: &str) {
        if key.is_empty() || !s(&self.fields[key]).is_empty() {
            return;
        }
        if let Some(t) = v
            .split('\0')
            .map(|x| x.trim_start_matches('\u{feff}').trim())
            .find(|x| !x.is_empty())
        {
            self.fields[key] = json!(t);
        }
    }
    fn picture(&mut self, img: &[u8], front: bool) {
        if (self.cover.is_empty() || front) && (101..=12 * 1024 * 1024).contains(&img.len()) {
            self.cover = img.to_vec()
        }
    }
    fn apic(&mut self, mut b: &[u8], v2: bool) -> Option<()> {
        let enc = block(&mut b, 1)?[0];
        let len = if v2 {
            3
        } else {
            b.iter().position(|&x| x == 0)? + 1
        };
        block(&mut b, len)?;
        let front = block(&mut b, 1)?[0] == 3;
        let width = if enc == 1 || enc == 2 { 2 } else { 1 };
        while block(&mut b, width)?.iter().any(|&v| v != 0) {}
        self.picture(b, front);
        Some(())
    }
    fn id3(&mut self, ver: u8, flags: u8, raw: &[u8]) -> Option<()> {
        let unpacked;
        let mut b = if flags & 128 != 0 && ver < 4 {
            unpacked = unsync(raw);
            unpacked.as_slice()
        } else {
            raw
        };
        if flags & 64 != 0 {
            let size = b.get(..4)?;
            let n = if ver == 4 { sync(size) } else { be(size) + 4 };
            block(&mut b, n)?;
        }
        let v2 = ver == 2;
        while !b.is_empty() {
            let h = block(&mut b, if v2 { 6 } else { 10 })?;
            let id = if v2 { &h[..3] } else { &h[..4] };
            let n = match ver {
                2 => be(&h[3..]),
                4 => sync(&h[4..8]),
                _ => be(&h[4..8]),
            };
            if n == 0 || !id.iter().all(u8::is_ascii_alphanumeric) {
                break;
            }
            let mut data = block(&mut b, n)?;
            let frame;
            if ver == 4 {
                if h[9] & 12 != 0 {
                    continue;
                }
                if h[9] & 1 != 0 {
                    block(&mut data, 4)?;
                }
                if h[9] & 2 != 0 || flags & 128 != 0 {
                    frame = unsync(data);
                    data = &frame
                }
            }
            let key = match id {
                b"TIT2" | b"TT2" => "title",
                b"TPE1" | b"TP1" => "artist",
                b"TALB" | b"TAL" => "album",
                b"TCON" | b"TCO" => "genre",
                b"TYER" | b"TDRC" | b"TYE" => "year",
                b"TPE2" | b"TP2" => "albumArtist",
                b"APIC" | b"PIC" => {
                    self.apic(data, v2);
                    continue;
                }
                _ => continue,
            };
            let (&enc, raw) = data.split_first()?;
            self.field(key, &decode(enc, raw));
        }
        Some(())
    }
    fn flac_picture(&mut self, mut b: &[u8]) -> Option<()> {
        let kind = be(block(&mut b, 4)?);
        for _ in 0..2 {
            let n = be(block(&mut b, 4)?);
            block(&mut b, n)?;
        }
        block(&mut b, 16)?;
        let len = be(block(&mut b, 4)?);
        self.picture(block(&mut b, len)?, kind == 3);
        Some(())
    }
    fn vorbis(&mut self, mut b: &[u8]) -> Option<()> {
        let vendor = le(&mut b)?;
        block(&mut b, vendor)?;
        for _ in 0..le(&mut b)? {
            let len = le(&mut b)?;
            let entry = String::from_utf8_lossy(block(&mut b, len)?);
            let Some((key, value)) = entry.split_once('=') else {
                continue;
            };
            let key = match key.to_ascii_uppercase().as_str() {
                "TITLE" => "title",
                "ARTIST" => "artist",
                "GENRE" => "genre",
                "ALBUM" => "album",
                "DATE" => "year",
                "ALBUMARTIST" => "albumArtist",
                "METADATA_BLOCK_PICTURE" => {
                    if let Ok(raw) = STANDARD.decode(value.trim()) {
                        self.flac_picture(&raw);
                    }
                    continue;
                }
                _ => continue,
            };
            self.field(key, value)
        }
        Some(())
    }
    fn flac(&mut self, f: &mut File, mut p: u64) -> Option<()> {
        for _ in 0..64 {
            let h = bytes(f, p, 4)?;
            let h = h.get(..4)?;
            let n = be(&h[1..]);
            p += 4;
            match h[0] & 127 {
                0 => {
                    let b = bytes(f, p, 18)?;
                    let rate = be(b.get(10..13)?) >> 4;
                    let samples = be(&b[13..18.min(b.len())]) & 0xfffffffff;
                    self.duration = (samples as u64 * 1000 + rate as u64 / 2)
                        .checked_div(rate as u64)
                        .unwrap_or_default()
                }
                4 => {
                    self.vorbis(&bytes(f, p, n)?);
                }
                6 => {
                    self.flac_picture(&bytes(f, p, n)?);
                }
                _ => {}
            }
            p += n as u64;
            if h[0] & 128 != 0 {
                break;
            }
        }
        Some(())
    }
    fn ogg(&mut self, mut b: &[u8]) -> Option<()> {
        let mut packet = Vec::new();
        while b.starts_with(b"OggS") {
            let n = block(&mut b, 27)?[26];
            for &l in block(&mut b, n as usize)? {
                packet.extend_from_slice(block(&mut b, l as usize)?);
                if l < 255 {
                    if let Some(data) = packet
                        .strip_prefix(b"OpusTags")
                        .or_else(|| packet.strip_prefix(b"\x03vorbis"))
                    {
                        return self.vorbis(data);
                    }
                    packet.clear()
                }
            }
        }
        Some(())
    }
    fn mp4(&mut self, f: &mut File) -> Option<()> {
        let mut p = 0;
        for _ in 0..200 {
            let h = bytes(f, p, 16)?;
            let (len, head) = match be(h.get(..4)?) {
                0 => (self.size.checked_sub(p)?, 8),
                1 => (be(h.get(8..16)?) as u64, 16),
                n => (n as u64, 8),
            };
            if len < head {
                return None;
            }
            if h.get(4..8)? == b"moov" {
                if len >= 64 << 20 {
                    return None;
                }
                let moov = bytes(f, p + head, (len - head) as usize)?;
                for (id, chunk) in atoms(&moov) {
                    if id == b"mvhd" {
                        let (i, end) = if chunk.first() == Some(&1) {
                            (20, 32)
                        } else {
                            (12, 20)
                        };
                        let scale = be(chunk.get(i..i + 4)?) as f64;
                        if scale > 0.0 {
                            self.duration =
                                (be(chunk.get(i + 4..end)?) as f64 * 1000.0 / scale).round() as u64
                        }
                    }
                    if id != b"udta" {
                        continue;
                    }
                    for (_, meta) in atoms(chunk).filter(|(k, _)| *k == b"meta") {
                        for (_, ilst) in atoms(meta.get(4..)?).filter(|(k, _)| *k == b"ilst") {
                            self.itunes(ilst);
                        }
                    }
                }
                break;
            }
            p = p.checked_add(len)?;
        }
        Some(())
    }
    fn itunes(&mut self, b: &[u8]) {
        for (k, item) in atoms(b) {
            for (_, data) in atoms(item).filter(|(id, _)| *id == b"data") {
                let Some(v) = data.get(8..) else { continue };
                let field = match k {
                    b"\xa9nam" => "title",
                    b"\xa9ART" => "artist",
                    b"\xa9alb" => "album",
                    b"\xa9gen" => "genre",
                    b"\xa9day" => "year",
                    b"aART" => "albumArtist",
                    b"covr" => {
                        self.picture(v, false);
                        continue;
                    }
                    _ => continue,
                };
                self.field(field, &String::from_utf8_lossy(v))
            }
        }
    }
    fn parse(&mut self, path: &Path) -> Option<()> {
        let mut f = File::open(path).ok()?;
        self.size = f.metadata().ok()?.len();
        let mut h = bytes(&mut f, 0, 10)?;
        let mut pos = 0;
        if h.starts_with(b"ID3") {
            let n = sync(h.get(6..10)?);
            self.id3(h[3], h[5], &bytes(&mut f, 10, n.min(24 << 20))?);
            pos = 10 + n as u64 + if h[5] & 16 != 0 { 10 } else { 0 };
            h = bytes(&mut f, pos, 10)?;
        }
        if h.starts_with(b"fLaC") {
            self.flac(&mut f, pos + 4);
        } else if h.starts_with(b"OggS") {
            self.ogg(&bytes(&mut f, pos, self.size.min(4 << 20) as usize)?);
        } else if h.get(4..8) == Some(b"ftyp") {
            self.mp4(&mut f);
        }
        if self.size >= 128 && (self.fields["title"].is_null() || self.fields["artist"].is_null()) {
            let t = bytes(&mut f, self.size - 128, 128)?;
            if t.starts_with(b"TAG") {
                for (i, key) in ["title", "artist", "album"].iter().enumerate() {
                    self.field(key, &decode(0, t.get(3 + i * 30..33 + i * 30)?))
                }
            }
        }
        Some(())
    }
    pub fn load(path: &Path) -> Self {
        let mut tags = Tags::default();
        tags.parse(path);
        tags
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unicode_tags() {
        assert_eq!(decode(0, b"\xd2\xe5\xf1\xf2 \xa8"), "Тест Ё");
        let mut t = Tags::default();
        t.id3(3, 0, b"TIT2\0\0\0\x07\0\0\x01\xfe\xff\x04\x2f\x04\x01")
            .unwrap();
        assert_eq!(t.fields["title"], "ЯЁ");
        let tag = b"TT2\0\0\x02\x03A";
        let mut t = Tags::default();
        t.id3(2, 0, tag).unwrap();
        assert_eq!(t.fields["title"], "A")
    }
    #[test]
    fn reject_truncated_frames() {
        for n in 0..20 {
            let mut tags = Tags::default();
            let b = vec![255u8; n];
            tags.id3(4, 0, &b);
            tags.flac_picture(&b);
            tags.vorbis(&b);
            tags.ogg(&b);
            tags.itunes(&b);
            assert!(tags.cover.is_empty());
        }
    }
    #[test]
    fn opus_and_mp4() {
        let mut t = Tags::default();
        let comments = b"OpusTags\0\0\0\0\x01\0\0\0\x07\0\0\0TITLE=A";
        let mut packet = b"OggS".to_vec();
        packet.resize(26, 0);
        packet.extend([1, comments.len() as u8]);
        packet.extend(comments);
        t.ogg(&packet).unwrap();
        t.itunes(b"\0\0\0\x19\xa9ART\0\0\0\x11data\0\0\0\0\0\0\0\0B");
        assert_eq!(t.fields, json!({"title":"A","artist":"B"}))
    }
}
