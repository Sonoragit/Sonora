use super::*;
use regex::Regex;
use std::{collections::HashSet, sync::LazyLock};
pub fn parse(input: &str) -> Result<V> {
    let info = Regex::new(r"(?i)^#EXTINF:[^,]*,(.+)$")?;
    let skip = Regex::new(r"(?i)^(?:#|[a-z]:\\|/|https?:)")?;
    let strip = Regex::new(r"^\s*\d{1,4}\s*[.)\-:]\s+|\s+\d{1,2}:\d{2}(:\d{2})?\s*$")?;
    let sep = Regex::new(r"\t|;|\s\|\s")?;
    let mut seen = HashSet::new();
    let mut out = vec![];
    for line in input.lines().map(str::trim) {
        let line = if let Some(c) = info.captures(line) {
            c.get(1).unwrap().as_str()
        } else if skip.is_match(line) {
            continue;
        } else {
            line
        };
        let clean = strip.replace_all(line, "");
        let value = sep.replace_all(&clean, " — ");
        let title = value.trim_matches('"').trim();
        if title.chars().count() > 1 && seen.insert(title.to_lowercase()) {
            out.push(json!(title))
        }
        if out.len() == 1500 {
            break;
        }
    }
    Ok(V::Array(out))
}
fn tokens(line: &str) -> Vec<String> {
    static ANNOTATION: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[\(\[\{].*?[\)\]\}]").unwrap());
    ANNOTATION
        .replace_all(line, " ")
        .to_lowercase()
        .replace('ё', "е")
        .split(|c: char| !c.is_alphanumeric())
        .filter(|&w| {
            !matches!(
                w,
                "" | "feat"
                    | "ft"
                    | "featuring"
                    | "official"
                    | "video"
                    | "audio"
                    | "lyrics"
                    | "music"
                    | "clip"
                    | "remastered"
                    | "remaster"
                    | "hd"
                    | "hq"
                    | "the"
                    | "и"
                    | "prod"
            )
        })
        .map(str::to_owned)
        .collect()
}
fn hits(want: &[String], have: &HashSet<String>) -> f64 {
    want.iter().filter(|w| have.contains(*w)).count() as f64 / want.len().max(1) as f64
}
pub fn best(line: &str, items: &[V]) -> V {
    let words = tokens(line);
    if words.is_empty() {
        return V::Null;
    }
    let title = tokens(
        [" - ", " – ", " — "]
            .iter()
            .find_map(|sep| line.split_once(sep).map(|p| p.1))
            .unwrap_or(line),
    );
    let mut best = &V::Null;
    let mut high = 0.0;
    for t in items.iter().filter(|t| t["streamable"] != false) {
        let mut have = tokens(s(&t["title"])).into_iter().collect::<HashSet<_>>();
        let mut score = hits(&title, &have) * 0.3;
        have.extend(tokens(s(&t["artist"])));
        score += hits(&words, &have);
        if t["snippet"] == true {
            score -= 0.25
        }
        if score >= 0.5 && score > high {
            best = t;
            high = score
        }
    }
    best.clone()
}
