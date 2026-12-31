//! Resolve Sonora media URLs and HTTP byte ranges. Electron streams exactly
//! the selected bytes to Chromium, with no audio data on the JSON pipe.
use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};

fn mime(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "mp4" | "m4v" => "video/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "oga" | "ogg" | "opus" => "audio/ogg",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => return None,
    })
}
fn range(header: &str, size: u64) -> Result<Option<(u64, u64)>> {
    let Some(spec) = header.strip_prefix("bytes=") else {
        return Ok(None);
    };
    let (a, b) = spec.split_once('-').ok_or("range")?;
    let last = size.checked_sub(1).ok_or("empty")?;
    let (start, end) = if a.is_empty() {
        (size.saturating_sub(b.parse()?), last)
    } else {
        (
            a.parse()?,
            if b.is_empty() {
                last
            } else {
                last.min(b.parse()?)
            },
        )
    };
    if start > end {
        return Err("range".into());
    }
    Ok(Some((start, end)))
}
pub fn resolve(req: &V) -> Result<V> {
    let raw = s(&req["key"]).split('.').next().unwrap_or_default();
    let path = String::from_utf8(URL_SAFE_NO_PAD.decode(raw)?)?;
    let file = Path::new(&path);
    let Some(content) = mime(&desktop::extension(file)) else {
        return Ok(json!({"status":403}));
    };
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Ok(json!({"status":404}));
    }
    let size = meta.len();
    let mut headers = json!({"Content-Type":content,"Accept-Ranges":"bytes","Access-Control-Allow-Origin":"*","Cache-Control":"no-cache"});
    match range(s(&req["range"]), size) {
        Ok(None) => {
            headers["Content-Length"] = json!(size.to_string());
            Ok(json!({"status":200,"headers":headers,"path":path}))
        }
        Ok(Some((start, end))) => {
            headers["Content-Range"] = json!(format!("bytes {start}-{end}/{size}"));
            headers["Content-Length"] = json!((end - start + 1).to_string());
            Ok(
                json!({"status":206,"headers":headers,"path":path,"options":{"start":start,"end":end}}),
            )
        }
        Err(_) => {
            headers["Content-Range"] = json!(format!("bytes */{size}"));
            Ok(json!({"status":416,"headers":headers}))
        }
    }
}

fn hsl([r, g, b]: [f64; 3]) -> (f64, f64, f64) {
    let hi = r.max(g).max(b);
    let lo = r.min(g).min(b);
    let diff = hi - lo;
    let light = (hi + lo) / 2.;
    if diff == 0. {
        return (0., 0., light);
    }
    let sat = diff / (1. - (2. * light - 1.).abs());
    let hue = if hi == r {
        (g - b) / diff
    } else if hi == g {
        (b - r) / diff + 2.
    } else {
        (r - g) / diff + 4.
    };
    (hue.rem_euclid(6.), sat, light)
}
pub fn accent(p: &V) -> V {
    let mut bins = [[0.; 4]; 18];
    for rgba in list(&p["pixels"]).as_chunks::<4>().0 {
        let rgb = [0, 1, 2].map(|i| num(&rgba[i]).min(255) as f64 / 255.);
        let (h, s, l) = hsl(rgb);
        if s < 0.25 || !(0.15..=0.85).contains(&l) {
            continue;
        }
        let weight = s * (1. - (l - 0.5).abs());
        let bin = &mut bins[(h * 3.) as usize % 18];
        for i in 0..3 {
            bin[i] += rgb[i] * weight
        }
        bin[3] += weight;
    }
    let top = bins
        .into_iter()
        .reduce(|a, b| if b[3] > a[3] { b } else { a })
        .unwrap();
    if top[3] <= 4. {
        return V::Null;
    }
    let (h, s, l) = hsl([0, 1, 2].map(|i| top[i] / top[3]));
    let l = if p["light"] == true {
        0.45
    } else {
        l.clamp(0.58, 0.66)
    };
    let c = (1. - (2. * l - 1.).abs()) * s.max(0.6);
    let x = c * (1. - (h % 2. - 1.).abs());
    let rgb = match h as usize {
        0 => [c, x, 0.],
        1 => [x, c, 0.],
        2 => [0., c, x],
        3 => [0., x, c],
        4 => [x, 0., c],
        _ => [c, 0., x],
    };
    let [r, g, b] = rgb.map(|v| ((v + l - c / 2.) * 255.).round() as u8);
    json!(format!("#{r:02x}{g:02x}{b:02x}"))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ranges() {
        assert_eq!(range("", 0).unwrap(), None);
        for (text, res) in [
            ("bytes=10-20", (10, 20)),
            ("bytes=1-", (1, 99)),
            ("bytes=-12", (88, 99)),
            ("bytes=0-1000", (0, 99)),
        ] {
            assert_eq!(range(text, 100).unwrap(), Some(res))
        }
        for bad in ["bytes=100-", "bytes=5-3", "bytes=-0", "bytes=invalid"] {
            assert!(range(bad, 100).is_err())
        }
    }
    #[test]
    fn colors() {
        assert_eq!(
            accent(&json!({"pixels":([255,0,0,255].repeat(10))})),
            "#ff2929"
        );
        assert!(accent(&json!({"pixels":([100,100,100,255].repeat(10))})).is_null());
    }
}
