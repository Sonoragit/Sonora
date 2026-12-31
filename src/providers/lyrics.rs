//! Catalog matching, timeout handling and the v2 disk cache. The transport
//! performs Unicode NFKD with the same ICU version as Chromium.
use super::*;
use regex::Captures;
use std::fmt::Write as _;
use std::sync::LazyLock;

fn query(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            encoded.push(char::from(byte));
        } else {
            let _ = write!(encoded, "%{byte:02X}");
        }
    }
    encoded
}

fn decode(text: &str) -> String {
    static ENT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)&(#[x][a-f0-9]+|#[0-9]+|[a-z]+);").unwrap());
    ENT.replace_all(text, |caps: &Captures| {
        let val = caps[1].to_ascii_lowercase();
        let c = match val.as_str() {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            _ => val
                .strip_prefix("#x")
                .and_then(|hex| u32::from_str_radix(hex, 16).ok())
                .or_else(|| val.strip_prefix('#')?.parse().ok())
                .and_then(char::from_u32),
        };
        c.map(|v| v.to_string())
            .unwrap_or_else(|| caps[0].to_owned())
    })
    .into_owned()
}
fn plain_text(html: &str) -> String {
    static TAG: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)<(/?[a-z0-9]+)\b[^>]*>").unwrap());
    static BR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n{3,}").unwrap());
    let mut output = String::new();
    let (mut depth, mut skip, mut prev) = (0usize, 0usize, 0);
    for cap in TAG.captures_iter(html) {
        let tag = cap.get(0).unwrap();
        if depth > 0 && skip == 0 {
            output += &html[prev..tag.start()]
        }
        prev = tag.end();
        match cap[1].to_ascii_lowercase().as_str() {
            "div" if depth == 0 && tag.as_str().contains("data-lyrics-container=\"true\"") => {
                if !output.is_empty() {
                    output.push('\n')
                }
                depth = 1;
            }
            "div" if depth != 0 => {
                depth += 1;
                if skip == 0 && tag.as_str().contains("data-exclude-from-selection") {
                    skip = depth
                }
            }
            "/div" if depth != 0 => {
                if skip == depth {
                    skip = 0
                }
                depth -= 1;
            }
            "br" if depth != 0 && skip == 0 => output.push('\n'),
            _ => {}
        }
    }
    if depth > 0 && skip == 0 {
        output += &html[prev..]
    }
    BR.replace_all(decode(&output).trim(), "\n\n").into_owned()
}

#[derive(Default)]
struct Probe {
    answered: bool,
    failed: bool,
}
impl Probe {
    fn fetch(&mut self, client: &Client, source: &str, urls: Vec<String>) -> Vec<V> {
        let mut results = vec![];
        let mut todo = urls;
        let attempts = if source == "lrclib" { 2 } else { 1 };
        for _ in 0..attempts {
            if todo.is_empty() {
                break;
            }
            let Ok(response) = client.ask("catalog", json!({"source":source,"urls":todo})) else {
                self.failed = true;
                continue;
            };
            let mut retry = vec![];
            for (i, url) in todo.into_iter().enumerate() {
                let r = &response[i];
                if r["answered"] == true {
                    self.answered = true;
                    if !r["value"].is_null() {
                        results.push(r["value"].clone())
                    }
                } else {
                    self.failed = true;
                    retry.push(url)
                }
            }
            todo = retry;
        }
        results
    }
    fn timed(&mut self, client: &Client, terms: &V, folded: &V, q: &str, duration: u64) -> V {
        const BASE: &str = "https://lrclib.net/api/search?";
        let mut plain = V::Null;
        let count = if q.is_empty() { list(terms).len() } else { 1 };
        for i in 0..count {
            let urls = if q.is_empty() {
                let c = &terms[i];
                let artist = query(s(&c["query"]));
                let title = query(s(&c["t"]));
                vec![
                    format!("{BASE}track_name={title}&artist_name={artist}"),
                    format!("{BASE}q={artist}%20{title}"),
                ]
            } else {
                vec![format!("{BASE}q={}", query(q))]
            };
            let mut items = vec![];
            for response in self.fetch(client, "lrclib", urls) {
                if let V::Array(found) = response {
                    items.extend(found)
                }
            }
            let choices = if q.is_empty() {
                json!([folded[i]])
            } else {
                json!([])
            };
            let found = crate::lyrics::pick(
                &json!({"items":items,"candidates":choices,"duration":duration}),
            );
            if !list(&found["synced"]).is_empty() {
                return found;
            }
            if plain.is_null() {
                plain = found
            }
        }
        plain
    }
    fn untimed(&mut self, client: &Client, terms: &V, folded: &V, q: &str) -> V {
        let phrase = if !q.is_empty() {
            q.to_owned()
        } else if terms[0].is_object() {
            format!("{} {}", s(&terms[0]["query"]), s(&terms[0]["t"]))
        } else {
            return V::Null;
        };
        let url = format!(
            "https://genius.com/api/search/multi?per_page=5&q={}",
            query(&phrase)
        );
        let found = self.fetch(client, "index", vec![url]);
        let Some(items) = found.first() else {
            return V::Null;
        };
        let index = if q.is_empty() {
            let selection =
                crate::lyrics::pick(&json!({"items":items,"candidates":folded,"indexOnly":true}));
            let Some(i) = selection.as_u64() else {
                return V::Null;
            };
            i as usize
        } else {
            0
        };
        let song = &items[index];
        let url = s(&song["url"]);
        if !url.starts_with("https://genius.com/") {
            return V::Null;
        }
        let page = self.fetch(client, "page", vec![url.into()]);
        let text = plain_text(page.first().map_or("", s));
        if text.is_empty() {
            return V::Null;
        }
        json!({"source":"Genius","synced":[],"plain":text,"title":song["title"],"artist":s(&song["artist_names"]),"url":url})
    }
}
fn has(result: &V) -> bool {
    !list(&result["synced"]).is_empty() || !s(&result["plain"]).is_empty()
}
impl Client {
    pub(super) fn lyrics(&self, dir: &Path, arg: &V) -> Result<V> {
        let track = &arg["track"];
        if !track.is_object() {
            return Ok(V::Null);
        }
        let q = s(&arg["q"]);
        let duration = (track["duration"].as_f64().unwrap_or_default() / 1000.).round() as u64;
        let raw = if q.is_empty() {
            format!(
                "v2|{}|{}|{duration}",
                s(&track["artist"]),
                s(&track["title"])
            )
        } else {
            format!("v2q:{q}|{duration}")
        };
        let folder = dir.join("lyrics");
        let path = folder.join(format!("{}.json", desktop::digest(&raw)));
        if let Ok(saved) = read(&path) {
            if has(&saved) {
                return Ok(saved);
            }
        }
        let terms = crate::lyrics::candidates(track);
        let folded = if !q.is_empty() || list(&terms).is_empty() {
            terms.clone()
        } else {
            self.ask("normalize", terms.clone())?
        };
        let mut probe = Probe::default();
        let mut result = probe.timed(self, &terms, &folded, q, duration);
        if !has(&result) {
            result = probe.untimed(self, &terms, &folded, q)
        }
        if has(&result) {
            if fs::create_dir_all(&folder).is_ok() {
                let _ = save(&path, &result);
            }
        } else if !probe.answered && probe.failed {
            return Err(
                "Сервисы текстов не отвечают — проверь интернет или VPN и попробуй ещё раз.".into(),
            );
        }
        Ok(result)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn markup_and_entities() {
        let html = r#"<b>Outside</b><div data-lyrics-container="true"><a>A</a><br/>B<div data-exclude-from-selection><div>skip</div>this</div> &amp; &#x41;</div><div data-lyrics-container="true">C</div>"#;
        assert_eq!(plain_text(html), "A\nB & A\nC");
        assert_eq!(decode("&#999999999; &#35;"), "&#999999999; #");
        assert_eq!(query("Я & +"), "%D0%AF%20%26%20%2B");
    }
}
