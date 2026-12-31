//! Extract an audio elementary stream from 188-byte MPEG transport packets.
//! Retain only the current PES while parsing program tables.
use super::*;

fn field(b: &[u8], mask: u8) -> usize {
    (usize::from(b[0] & mask) << 8) | usize::from(b[1])
}
fn section(data: &[u8], id: u8) -> Option<&[u8]> {
    let table = data.get(1 + usize::from(*data.first()?)..)?;
    if table.len() < 3 || table[0] != id {
        return None;
    }
    let end = (3 + field(&table[1..], 15)).checked_sub(4)?;
    table.get(..end)
}
fn program_pid(data: &[u8]) -> Option<usize> {
    section(data, 0)?
        .get(8..)?
        .as_chunks::<4>()
        .0
        .iter()
        .find(|e| field(&e[..], 255) != 0)
        .map(|e| field(&e[2..], 31))
}
fn audio_pid(data: &[u8]) -> Option<(usize, &'static str)> {
    let t = section(data, 2)?;
    if t.len() < 12 {
        return None;
    }
    let mut b = t.get(12 + field(&t[10..], 15)..)?;
    while b.len() >= 5 {
        let kind = match b[0] {
            3 | 4 => "mp3",
            15 | 17 => "aac",
            _ => "",
        };
        if !kind.is_empty() {
            return Some((field(&b[1..], 31), kind));
        }
        b = b.get(5 + field(&b[3..], 15)..)?;
    }
    None
}

fn flush(pes: &[u8], out: &mut impl Write) -> Result<bool> {
    if pes.is_empty() {
        return Ok(false);
    }
    if pes.len() < 9 || !pes.starts_with(b"\0\0\x01") {
        return Err("Повреждён заголовок PES".into());
    }
    let n = field(&pes[4..], 255);
    let end = if n == 0 { pes.len() } else { 6 + n };
    let body = pes
        .get(9 + usize::from(pes[8])..end)
        .ok_or("Неполный пакет PES")?;
    out.write_all(body)?;
    Ok(!body.is_empty())
}
pub(super) fn unpack(
    mut src: impl BufRead,
    mut out: impl Write,
    t: &V,
    cover: &[u8],
) -> Result<&'static str> {
    let mut pmt = None;
    let mut stream = None;
    let mut pes = Vec::new();
    let mut wrote = false;
    let mut pkt = [0u8; 188];
    while !src.fill_buf()?.is_empty() {
        src.read_exact(&mut pkt)?;
        if pkt[0] != 0x47 {
            return Err("Нарушена синхронизация MPEG-TS".into());
        }
        let pid = field(&pkt[1..], 31);
        let start = pkt[1] & 64 != 0;
        if pkt[3] & 16 == 0 {
            continue;
        }
        let offset = if pkt[3] & 32 != 0 {
            5 + usize::from(pkt[4])
        } else {
            4
        };
        let Some(data) = pkt.get(offset..) else {
            continue;
        };
        if start && pid == 0 {
            pmt = program_pid(data);
        } else if start && pmt == Some(pid) && stream.is_none() {
            stream = audio_pid(data);
            if matches!(stream, Some((_, "mp3"))) {
                write_tags(&mut out, t, cover)?
            }
        } else if stream.is_some_and(|(id, _)| id == pid) {
            if start {
                wrote |= flush(&pes, &mut out)?;
                pes.clear();
            } else if pes.is_empty() {
                continue;
            }
            if pes.len() > 8 * 1024 * 1024 {
                return Err("Слишком большой пакет PES".into());
            }
            pes.extend_from_slice(data)
        }
    }
    wrote |= flush(&pes, &mut out)?;
    if !wrote {
        return Err("Не удалось разобрать аудиопоток.".into());
    }
    Ok(stream.ok_or("Нет аудиодорожки")?.1)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tables_and_pes() {
        let packet = |pid: u8, payload: &[u8]| {
            let mut p = vec![0x47, 0x40, pid, 0x10];
            p.extend(payload);
            p.resize(188, 255);
            p
        };
        let input = [
            packet(0, &[0, 0, 0xb0, 13, 0, 1, 193, 0, 0, 0, 1, 224, 5]),
            packet(
                5,
                &[
                    0, 2, 0xb0, 18, 0, 1, 193, 0, 0, 224, 7, 240, 0, 15, 224, 7, 240, 0,
                ],
            ),
            packet(7, &[0, 0, 1, 192, 0, 6, 128, 0, 0, 1, 2, 3]),
        ]
        .concat();
        let mut bytes = vec![];
        assert_eq!(
            unpack(&input[..], &mut bytes, &V::Null, &[]).unwrap(),
            "aac"
        );
        assert_eq!(bytes, vec![1, 2, 3]);
        assert!(unpack(&input[..input.len() - 1], &mut bytes, &V::Null, &[]).is_err());
    }
}
