//! Match catalog metadata and align existing LRC timestamps. All parsing is
//! local. A duration mismatch disables highlighting but retains plain text.
use super::*;
use regex::{Captures, Regex};
use std::collections::HashSet;
macro_rules! re {
    ($expr:literal) => {{
        static PATTERN: std::sync::LazyLock<Regex> =
            std::sync::LazyLock::new(|| Regex::new($expr).unwrap());
        &*PATTERN
    }};
}
fn version(x: &str) -> bool {
    re!(r"(?i)remix|\bmix\b|\bedit\b|flip|bootleg|mash\s*-?up|cover|instrumental|karaoke|\bpart\b|\bpt\b|ремикс|кавер|минус|караоке|инструментал|часть").is_match(x)
    &&!re!(r"(?i)original mix|radio edit").is_match(x)
}
fn clean(input: &str) -> String {
    let t = re!(r"\[([^\]]*)\]").replace_all(input, |m: &Captures| {
        if version(&m[1]) {
            format!(" {} ", &m[1])
        } else {
            " ".into()
        }
    });
    let noise = re!(
        r"(?i)prod|official|video|audio|lyric|visuali[sz]er|remaster|\bmv\b|\bclip\b|клип|премьера|\bhd\b|\bhq\b|explicit|free\s*d(?:own)?l|out now|\blive\b|acoustic|акустик|slowed|sped\s*up|speed\s*up|reverb|nightcore|original mix|radio edit|(?:album|single) version|текст|альбом"
    );
    let t = re!(r"\(([^)]*)\)").replace_all(&t, |m: &Captures| {
        if noise.is_match(&m[1]) && !version(&m[1]) {
            " ".to_owned()
        } else {
            m[0].to_owned()
        }
    });
    let t=re!(r"(?i)\s+[|│].*$|\s+(?:prod\.?|produced by)\s.*$|\s+[-–—]\s+(?:\d{4}\s+)?(?:remaster(?:ed)?|live|radio edit|single version|album version)\b.*$|\s+[-–—+]?\s*(?:slowed|sped\s*up|speed\s*up|nightcore)(?:\s*(?:\+|&|and|n)?\s*reverb)?\s*$").replace(&t,"");
    t.split_whitespace().collect::<Vec<_>>().join(" ")
}
fn no_feat(t: &str) -> String {
    let t=re!(r"(?i)\s*[(\[]\s*(?:feat\.?|ft\.?|featuring|при уч\.?)\s[^)\]]*[)\]]|\s+(?:feat\.?|ft\.?|featuring|при уч\.?)\s.*$").replace_all(t,"");
    t.split_whitespace().collect::<Vec<_>>().join(" ")
}
pub fn candidates(track: &V) -> V {
    let title = clean(s(&track["title"]));
    let split = re!(r"\s+[-–—]\s+")
        .find(&title)
        .map(|m| (&title[..m.start()], &title[m.end()..]));
    let mut out = vec![];
    let mut add = |artist: &str, title: &str| {
        let a = clean(artist);
        let t = no_feat(&clean(title));
        if a.is_empty() || t.is_empty() {
            return;
        }
        let q = re!(r"(?i)[\s_-]+(?:official|topic|vevo)\s*$")
            .replace(&no_feat(&a), "")
            .to_string();
        let item = json!({"a":a,"t":t,"query":q});
        if !out.contains(&item) {
            out.push(item)
        }
    };
    if let Some((a, t)) = split {
        add(a, t)
    }
    add(s(&track["artist"]), &title);
    if let Some((a, t)) = split {
        add(t, a)
    }
    V::Array(out)
}
fn norm(input: &str) -> String {
    const LATIN: [&str; 32] = [
        "a", "b", "v", "g", "d", "e", "zh", "z", "i", "y", "k", "l", "m", "n", "o", "p", "r", "s",
        "t", "u", "f", "kh", "ts", "ch", "sh", "shch", "", "y", "", "e", "yu", "ya",
    ];
    let mut key = String::new();
    for c in input.to_lowercase().chars() {
        match c {
            'а'..='я' => key.push_str(LATIN[c as usize - 'а' as usize]),
            'ё' => key.push('e'),
            _ if c.is_alphanumeric() => key.push(c),
            _ => {}
        }
    }
    key
}
fn titles(title: &str) -> HashSet<String> {
    let t = no_feat(&clean(title));
    let mut keys = HashSet::from([norm(&t)]);
    if re!(r"(?i)[а-яё]").is_match(&t) {
        let plain = re!(r"\(([^)]*)\)").replace_all(&t, |m: &Captures| {
            if re!(r"(?i)[а-яё\d]").is_match(&m[1]) || version(&m[1]) {
                m[0].to_owned()
            } else {
                " ".to_string()
            }
        });
        keys.insert(norm(&plain));
    }
    keys.remove("");
    keys
}
fn artists(raw: &str) -> HashSet<String> {
    let mut keys = HashSet::new();
    let mut add = |v: &str| {
        for part in std::iter::once(v)
            .chain(re!(r"(?i)\s*[,;&/+]\s*|\s+(?:x|х|и|and|feat\.?|ft\.?|featuring)\s+").split(v))
        {
            let p = re!(r"(?i)^the\s+").replace(part.trim(), "");
            keys.insert(norm(&p));
            keys.insert(norm(
                &re!(r"(?i)[\s_-]+(?:official|music|topic|vevo)\s*$|vevo$").replace(&p, ""),
            ));
        }
    };
    add(raw);
    let parens = re!(r"\(([^)]*)\)");
    add(&parens.replace_all(raw, " "));
    for m in parens.captures_iter(raw) {
        add(&m[1])
    }
    keys.remove("");
    keys
}
fn exact(c: &V, row: &V) -> bool {
    let [title, artist] = [s(&row["matchTitle"]), s(&row["matchArtist"])];
    !titles(s(&c["t"])).is_disjoint(&titles(title))
        && !artists(s(&c["a"])).is_disjoint(&artists(artist))
}
fn parse(input: &str) -> Vec<V> {
    let mut lines = vec![];
    for line in input.lines() {
        let text = re!(r"\[[^\]]*\]").replace_all(line, "");
        for cap in re!(r"\[([0-9]+):([0-9]+(?:[.:][0-9]+)?)\]").captures_iter(line) {
            let Ok(min) = cap[1].parse::<f64>() else {
                continue;
            };
            let Ok(sec) = cap[2].replace(':', ".").parse::<f64>() else {
                continue;
            };
            let time = ((min * 60. + sec) * 1000.).round() as u64;
            lines.push(json!({"t":time,"l":text.trim()}))
        }
    }
    lines.sort_by_key(|x| num(&x["t"]));
    lines
}
pub fn pick(a: &V) -> V {
    let candidates = list(&a["candidates"]);
    let dur = num(&a["duration"]) as f64;
    let mut best = None;
    let mut score = f64::NEG_INFINITY;
    for (i, r) in list(&a["items"]).iter().enumerate() {
        if !candidates.is_empty() && !candidates.iter().any(|c| exact(c, r)) {
            continue;
        }
        if a["indexOnly"] == true {
            return json!(i);
        }
        let synced = s(&r["syncedLyrics"]);
        if synced.is_empty() && s(&r["plainLyrics"]).is_empty() {
            continue;
        }
        let diff = if dur == 0. {
            0.
        } else {
            (r["duration"].as_f64().unwrap_or_default() - dur).abs()
        };
        let timed = !synced.is_empty() && diff <= 3.;
        let rank = if timed { 1000. } else { 0. } - diff;
        if rank > score {
            score = rank;
            best = Some((r, timed))
        }
    }
    let Some((r, timed)) = best else {
        return V::Null;
    };
    let mut lines = parse(s(&r["syncedLyrics"]));
    let mut plain = s(&r["plainLyrics"]).to_string();
    if plain.is_empty() {
        let joined = lines
            .iter()
            .map(|x| s(&x["l"]))
            .collect::<Vec<_>>()
            .join("\n");
        plain = re!(r"\n{3,}")
            .replace_all(joined.trim(), "\n\n")
            .into_owned();
    }
    if !timed {
        lines.clear()
    }
    json!({"source":"LRCLIB","synced":lines,"plain":plain,"title":r["trackName"],"artist":r["artistName"],"url":""})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn metadata() {
        let c = candidates(&json!({"title":"Тест — Ёж (Official Video)","artist":"Sample"}));
        assert_eq!(c[0]["t"], "Ёж");
        assert!(exact(
            &c[0],
            &json!({"matchTitle":"Ezh","matchArtist":"Test Official"})
        ));
        assert!(!exact(
            &c[0],
            &json!({"matchTitle":"Ezh [remix]","matchArtist":"Test"})
        ));
    }
    #[test]
    fn timing() {
        let mut a = json!({"duration":60,"items":[{"syncedLyrics":"[00:02.30][00:01:05]A\n[01:00]B","duration":61}]});
        let r = pick(&a);
        assert_eq!(r["synced"][0]["t"], 1050);
        assert_eq!(r["synced"][1]["t"], 2300);
        a["duration"] = json!(70);
        assert_eq!(pick(&a)["synced"], json!([]));
    }
}
