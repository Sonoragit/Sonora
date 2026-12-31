//! Export binary media through a separate pipe to keep UI requests responsive.
//! Frames have a 32-bit big-endian size. Only an explicit zero commits a file.
//! Disconnection, truncation or a decoding error removes the partial output.
use super::*;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read};
use std::path::PathBuf;

mod ts;

struct Frames<R> {
    source: R,
    left: usize,
    ended: bool,
}
impl<R: Read> Read for Frames<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.ended || buf.is_empty() {
            return Ok(0);
        }
        if self.left == 0 {
            let mut size = [0; 4];
            self.source.read_exact(&mut size)?;
            self.left = u32::from_be_bytes(size) as usize;
            if self.left == 0 {
                self.ended = true;
                return Ok(0);
            }
        }
        let length = self.left.min(buf.len());
        let n = self.source.read(&mut buf[..length])?;
        if n == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        self.left -= n;
        Ok(n)
    }
}
fn image_type(head: &[u8]) -> &'static str {
    if head.starts_with(b"\x89P") {
        "png"
    } else if head.starts_with(b"GIF") {
        "gif"
    } else if head.get(8..12) == Some(b"WEBP") {
        "webp"
    } else {
        "jpg"
    }
}
pub fn detect(head: &[u8]) -> &'static str {
    if head.first() == Some(&0x47) && head.get(188) == Some(&0x47) {
        "ts"
    } else if head.first() == Some(&0xff) && head.get(1).is_some_and(|v| v & 0xf6 == 0xf0) {
        "aac"
    } else if matches!(head.get(4..8), Some(b"ftyp" | b"styp")) {
        "m4a"
    } else if head.starts_with(b"OggS") {
        "opus"
    } else {
        "mp3"
    }
}
fn stem(template: &str, track: &V) -> String {
    let mut name = if template.is_empty() {
        "{artist} - {title}".to_string()
    } else {
        template.to_string()
    };
    for k in ["artist", "title", "genre", "id"] {
        let v = &track[k];
        let field = if v.is_number() {
            v.to_string()
        } else {
            s(v).to_string()
        };
        name = name.replace(&format!("{{{k}}}"), &field);
    }
    let cleaned = name.replace(|c: char| c.is_control() || r#"\/:*?"<>|"#.contains(c), " ");
    let mut base = String::new();
    for word in cleaned.split_whitespace() {
        if !base.is_empty() {
            base.push(' ')
        }
        base.push_str(word);
    }
    let mut boundary = base.len().min(224);
    while !base.is_char_boundary(boundary) {
        boundary -= 1;
    }
    let short = base[..boundary].chars().take(150).collect::<String>();
    let safe = short.trim_matches([' ', '.']);
    let device = safe
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    if safe.is_empty() {
        "track".into()
    } else if matches!(&*device, "AUX" | "CON" | "PRN" | "NUL")
        || (device.len() == 4
            && (device.starts_with("COM") || device.starts_with("LPT"))
            && device.as_bytes()[3].is_ascii_digit())
    {
        format!("_{safe}")
    } else {
        safe.into()
    }
}
fn frame(buf: &mut Vec<u8>, id: &[u8; 4], data: &[u8]) {
    buf.extend(id);
    buf.extend((data.len() as u32).to_be_bytes());
    buf.extend([0, 0]);
    buf.extend(data);
}
fn write_tags(dst: &mut impl Write, t: &V, cover: &[u8]) -> Result<()> {
    let mut body = Vec::new();
    for (field, id) in [
        ("title", b"TIT2"),
        ("artist", b"TPE1"),
        ("album", b"TALB"),
        ("genre", b"TCON"),
    ] {
        let text = s(&t[field]);
        if !text.is_empty() {
            let mut encoded = vec![1, 255, 254];
            encoded.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
            frame(&mut body, id, &encoded)
        }
    }
    let url = s(&t["url"]);
    if !url.is_empty() {
        let mut data = vec![0, 0];
        data.extend(url.encode_utf16().map(|u| u as u8));
        frame(&mut body, b"WXXX", &data)
    }
    if !cover.is_empty() {
        let mime = match image_type(cover) {
            "jpg" => "jpeg",
            ext => ext,
        };
        let mut data = format!("\0image/{mime}\0\x03\0").into_bytes();
        data.extend(cover);
        frame(&mut body, b"APIC", &data)
    }
    if body.len() >= 1 << 28 {
        return Err("Размер тегов превышает предел ID3".into());
    }
    dst.write_all(b"ID3\x03\0\0")?;
    dst.write_all(&[21, 14, 7, 0].map(|shift| (body.len() >> shift & 127usize) as u8))?;
    dst.write_all(&body)?;
    Ok(())
}
fn copy_mp3(mut src: impl Read, mut dst: impl Write) -> Result<()> {
    loop {
        let mut h = vec![];
        src.by_ref().take(10).read_to_end(&mut h)?;
        if !h.starts_with(b"ID3") || h.len() != 10 {
            dst.write_all(&h)?;
            io::copy(&mut src, &mut dst)?;
            break;
        }
        let mut size = h[6..10]
            .iter()
            .fold(0u64, |n, c| n << 7 | u64::from(c & 127));
        if h[5] & 16 != 0 {
            size += 10
        }
        if io::copy(&mut src.by_ref().take(size), &mut io::sink())? != size {
            return Err("Повреждён тег ID3".into());
        }
    }
    Ok(())
}

struct Partial(PathBuf);
impl Drop for Partial {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
fn new_file(path: &Path) -> io::Result<File> {
    let mut opt = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opt.mode(0o600);
    }
    opt.write(true).create_new(true).open(path)
}
fn publish(tmp: &Path, base: &str, ext: &str) -> Result<PathBuf> {
    // Prefer a hard link so a concurrent export can never overwrite this one.
    // On drives without hard links, reserve a new file exclusively and copy.
    for i in 1..=10000 {
        let suffix = if i == 1 {
            String::new()
        } else {
            format!(" ({i})")
        };
        let path = tmp.with_file_name(format!("{base}{suffix}.{ext}"));
        match fs::hard_link(tmp, &path) {
            Ok(()) => return Ok(path),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(_) => {}
        }
        let mut file = match new_file(&path) {
            Ok(f) => f,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.into()),
        };
        if let Err(e) = File::open(tmp)
            .and_then(|mut src| io::copy(&mut src, &mut file))
            .and_then(|_| file.sync_all())
        {
            drop(file);
            let _ = fs::remove_file(&path);
            return Err(e.into());
        }
        return Ok(path);
    }
    Err("Слишком много одноимённых файлов".into())
}

pub fn run(folder: &Path, mut input: impl BufRead) -> Result<()> {
    let mut line = String::new();
    input.by_ref().take(8 * 1024 * 1024).read_line(&mut line)?;
    if !line.ends_with('\n') {
        return Err("Некорректный заголовок".into());
    }
    let info: V = serde_json::from_str(&line)?;
    let t = &info["track"];
    let name = stem(s(&info["template"]), t);
    let len = num(&info["coverSize"]);
    if len > 64 * 1024 * 1024 {
        return Err("Слишком большая обложка".into());
    }
    let mut cover = vec![0; len as usize];
    input.read_exact(&mut cover)?;
    let mut stream = Frames {
        source: input,
        left: 0,
        ended: false,
    };
    let mut head = Vec::new();
    stream.by_ref().take(189).read_to_end(&mut head)?;
    if head.is_empty() {
        return Err("Пустой файл".into());
    }
    let mut kind = match s(&info["kind"]) {
        "cover" => image_type(&head),
        "copy" => {
            let ext = s(&info["ext"]).trim_start_matches('.');
            if !(1..=8).contains(&ext.len()) || !ext.bytes().all(|c| c.is_ascii_alphanumeric()) {
                return Err("Неверное расширение".into());
            }
            ext
        }
        "fmp4" => "m4a",
        _ => detect(&head),
    };
    let temp = folder.join(format!(".sonora-{}-{}.part", std::process::id(), now()));
    let file = new_file(&temp)?;
    let tmp = Partial(temp);
    let mut dst = BufWriter::with_capacity(128 * 1024, file);
    let tag = info["kind"] == "audio";
    let mut source = BufReader::with_capacity(128 * 1024, head.as_slice().chain(stream));
    if tag && kind == "ts" {
        kind = ts::unpack(&mut source, &mut dst, t, &cover)?;
    } else if tag && kind == "mp3" {
        write_tags(&mut dst, t, &cover)?;
        copy_mp3(source, &mut dst)?;
    } else {
        io::copy(&mut source, &mut dst)?;
    }
    dst.flush()?;
    dst.get_ref().sync_all()?;
    let size = dst.get_ref().metadata()?.len();
    drop(dst);
    let path = publish(&tmp.0, &name, kind)?;
    println!("{}", json!({"path":path,"ext":kind,"size":size}));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn format_and_names() {
        assert_eq!(detect(&[255, 251]), "mp3");
        assert_eq!(detect(&[255, 241]), "aac");
        assert_eq!(detect(b"....ftyp"), "m4a");
        assert_eq!(detect(b"OggS"), "opus");
        let t = json!({"artist":"Группа","title":"..//Трек: ?*","id":9});
        assert_eq!(stem("{title} {artist} {id}", &t), "Трек Группа 9");
        assert_eq!(stem("NUL", &t), "_NUL");
        assert!(stem(&"🎧".repeat(150), &t).len() <= 224);
    }
    #[test]
    fn truncated_frame_does_not_commit() {
        let mut src = Frames {
            source: &b"\0\0\0\x02x"[..],
            left: 0,
            ended: false,
        };
        assert_eq!(
            src.read_to_end(&mut vec![]).unwrap_err().kind(),
            io::ErrorKind::UnexpectedEof
        );
    }
    #[test]
    fn remove_multiple_old_headers() {
        let mut bytes = vec![];
        write_tags(&mut bytes, &json!({"title":"Один"}), &[]).unwrap();
        write_tags(&mut bytes, &json!({"title":"Два"}), &[]).unwrap();
        bytes.extend(b"payload");
        let mut raw = vec![];
        copy_mp3(&bytes[..], &mut raw).unwrap();
        assert_eq!(raw, b"payload");
    }
}
