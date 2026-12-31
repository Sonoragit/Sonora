use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use regex::Regex;
use sha1::{Digest, Sha1};
use std::{collections::HashSet, path::PathBuf, sync::LazyLock};

const COLLECTIONS: [&str; 4] = ["liked", "playlists", "local", "files"];
pub fn media(path: &str) -> String {
    let ext = extension(Path::new(path));
    format!("sonora://media/{}.{ext}", URL_SAFE_NO_PAD.encode(path))
}
pub fn digest(path: &str) -> String {
    format!("{:x}", Sha1::digest(path.as_bytes()))
}
pub fn extension(path: &Path) -> String {
    path.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}
fn library(dir: &Path) -> Result<V> {
    let mut lib = json!({});
    let mut invalid = false;
    for name in ["library.json", "library.backup.json"] {
        let file = dir.join(name);
        if !file.try_exists()? {
            continue;
        }
        if let Ok(v) = read(&file) {
            if valid(&v) {
                lib = v;
                invalid = false;
                break;
            }
        }
        invalid = true;
    }
    if invalid {
        return Err("Повреждённые данные библиотеки.".into());
    }
    for key in COLLECTIONS {
        if !lib[key].is_array() {
            lib[key] = json!([])
        }
    }
    for t in lib["files"].as_array_mut().unwrap() {
        if let Some(path) = t["path"].as_str() {
            t["src"] = json!(media(path))
        }
    }
    Ok(lib)
}
fn valid(lib: &V) -> bool {
    lib["liked"].is_array()
        && lib["playlists"].is_array()
        && COLLECTIONS
            .iter()
            .all(|&k| lib[k].is_null() || lib[k].is_array())
}
fn store_library(dir: &Path, lib: &V) -> Result<()> {
    if !valid(lib) {
        return Err("Повреждённые данные библиотеки.".into());
    }
    let path = dir.join("library.json");
    if let Ok(previous) = read(&path) {
        if valid(&previous) {
            save(&dir.join("library.backup.json"), &previous)?
        }
    }
    save(&path, lib)
}
fn merge(lib: &mut V, mut inc: V) -> Result<()> {
    if !inc.is_object() {
        return Err("Это не файл библиотеки.".into());
    }
    for k in COLLECTIONS {
        if inc[k].is_null() {
            continue;
        }
        let V::Array(incoming) = inc[k].take() else {
            return Err("Это не файл библиотеки.".into());
        };
        let key = |v: &V| {
            v["id"]
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| v["id"].to_string())
        };
        let target = lib[k].as_array_mut().ok_or("Ошибка библиотеки")?;
        let mut ids = target.iter().map(key).collect::<HashSet<_>>();
        target.extend(
            incoming
                .into_iter()
                .filter(|v| !v["id"].is_null() && ids.insert(key(v))),
        );
    }
    Ok(())
}
fn scan(path: &Path, depth: u8, files: &mut Vec<PathBuf>, seen: &mut HashSet<PathBuf>) {
    if files.len() >= 8000 {
        return;
    }
    let Ok(meta) = (if depth == 0 {
        path.metadata()
    } else {
        path.symlink_metadata()
    }) else {
        return;
    };
    if meta.is_dir() && depth <= 10 {
        let Ok(entries) = fs::read_dir(path) else {
            return;
        };
        let mut children = entries.flatten().map(|e| e.path()).collect::<Vec<_>>();
        children.sort_unstable();
        for p in children {
            if files.len() >= 8000 {
                break;
            }
            if p.file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .starts_with(['.', '$'])
                && p.is_dir()
            {
                continue;
            }
            scan(&p, depth + 1, files, seen);
        }
    } else if meta.is_file()
        && matches!(
            extension(path).as_str(),
            "mp3" | "m4a" | "mp4" | "aac" | "flac" | "wav" | "ogg" | "oga" | "opus" | "webm"
        )
        && seen.insert(path.into())
    {
        files.push(path.into())
    }
}
fn artwork(dir: &Path, file: &Path, id: &str, image: &[u8]) -> String {
    if !image.is_empty() {
        let ext = if image.starts_with(b"\x89P") {
            "png"
        } else if image.starts_with(b"GIF") {
            "gif"
        } else if image.get(8..12) == Some(b"WEBP") {
            "webp"
        } else {
            "jpg"
        };
        let dst = dir.join("covers").join(format!("{}.{ext}", &id[..16]));
        if fs::write(&dst, image).is_ok() {
            return format!("{}?v={}", media(&dst.to_string_lossy()), now());
        }
    }
    for name in [
        "cover", "folder", "front", "Cover", "Folder", "Front", "albumart", "AlbumArt",
    ] {
        for ext in ["jpg", "jpeg", "png", "webp"] {
            let dst = file.with_file_name(format!("{name}.{ext}"));
            if dst.is_file() {
                return media(&dst.to_string_lossy());
            }
        }
    }
    String::new()
}
fn local(dir: &Path, path: &Path) -> V {
    static PREFIX: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^\s*[0-9]{1,3}\s*[.\-)]\s*").unwrap());
    static SPLIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+[-–—]\s+").unwrap());
    let name = path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .replace('_', " ");
    let name = PREFIX.replace(&name, "");
    let (a, t) = SPLIT
        .find(&name)
        .map(|m| (&name[..m.start()], &name[m.end()..]))
        .unwrap_or(("", &name));
    let tags = tags::Tags::load(path);
    let get = |key: &str| s(&tags.fields[key]);
    let title = [get("title"), t.trim(), "Без названия"]
        .into_iter()
        .find(|x| !x.is_empty())
        .unwrap();
    let artist = [
        get("artist"),
        get("albumArtist"),
        a.trim(),
        "Неизвестный исполнитель",
    ]
    .into_iter()
    .find(|x| !x.is_empty())
    .unwrap();
    let file = path.to_string_lossy();
    let hash = digest(&file);
    let art = artwork(dir, path, &hash, &tags.cover);
    json!({"id":format!("f{}",&hash[..14]),"source":"local","path":file,"src":media(&file),"title":title,"artist":artist,
        "album":get("album"),"genre":get("genre"),"year":get("year").chars().take(4).collect::<String>(),"artwork":art,"duration":tags.duration,
        "plays":0,"likes":0,"url":"","artistUrl":"","waveform":"","downloadable":false,"streamable":true,"snippet":false,
        "created":"","added":now(),"size":tags.size})
}
pub fn add_paths(dir: &Path, paths: &V) -> V {
    let mut files = vec![];
    let mut seen = HashSet::new();
    for path in list(paths).iter().filter_map(V::as_str) {
        scan(Path::new(path), 0, &mut files, &mut seen)
    }
    let _ = fs::create_dir_all(dir.join("covers"));
    let workers = std::thread::available_parallelism()
        .map_or(1, usize::from)
        .min(4);
    let mut out = vec![V::Null; files.len()];
    let chunk = files.len().div_ceil(workers).max(1);
    std::thread::scope(|scope| {
        for (src, dst) in files.chunks(chunk).zip(out.chunks_mut(chunk)) {
            scope.spawn(move || {
                for (path, item) in src.iter().zip(dst) {
                    *item = local(dir, path)
                }
            });
        }
    });
    V::Array(out)
}
pub fn handle(dir: &Path, op: &str, data: V) -> Result<V> {
    match op {
        "mediaKind" => {
            let head = list(&data)
                .iter()
                .take(189)
                .map(|x| num(x) as u8)
                .collect::<Vec<_>>();
            Ok(json!(export::detect(&head)))
        }
        "media" => media::resolve(&data),
        "accent" => Ok(media::accent(&data)),
        "queue" => queue::apply(&data),
        "lyricsCandidates" => Ok(lyrics::candidates(&data)),
        "pickLyrics" => Ok(lyrics::pick(&data)),
        "settingsHtml" => Ok(controls::page(&data)),
        "init" => settings::init(dir, Path::new(s(&data))),
        "resetSettings" => settings::reset(data),
        "saveSettings" | "saveAccount" => {
            let file = if op == "saveSettings" {
                "settings.json"
            } else {
                "account.json"
            };
            if !data.is_object() {
                return Err("Неверный формат данных".into());
            }
            save(&dir.join(file), &data)?;
            Ok(json!(true))
        }
        "cover" => settings::cover(dir, Path::new(s(&data))),
        "background" => settings::background(dir, &data),
        "parseList" => playlist::parse(s(&data)),
        "filesExist" => Ok(V::Array(
            list(&data)
                .iter()
                .map(|p| json!(Path::new(s(p)).is_file()))
                .collect(),
        )),
        "getLibrary" => library(dir),
        "saveLibrary" => {
            store_library(dir, &data)?;
            Ok(json!(true))
        }
        "importLibrary" => {
            let mut lib = library(dir)?;
            merge(
                &mut lib,
                read(Path::new(s(&data))).map_err(|_| "Это не файл библиотеки.")?,
            )?;
            store_library(dir, &lib)?;
            Ok(lib)
        }
        "exportLibrary" => {
            save(Path::new(s(&data)), &library(dir)?)?;
            Ok(json!(true))
        }
        "getState" => Ok(read(&dir.join("state.json")).unwrap_or_default()),
        "saveState" => {
            save(&dir.join("state.json"), &data)?;
            Ok(json!(true))
        }
        "importTheme" => {
            let path = Path::new(s(&data));
            let t = read(path).map_err(|_| "Это не файл темы.")?;
            if !t["values"].is_object() {
                return Err("Это не файл темы Sonora.".into());
            }
            let fallback = path.file_name().unwrap_or_default().to_string_lossy();
            let name = t["name"]
                .as_str()
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| {
                    fallback
                        .trim_end_matches(".json")
                        .trim_end_matches(".sonora-theme")
                });
            Ok(json!({"name":name.chars().take(60).collect::<String>(),"values":t["values"]}))
        }
        "exportTheme" => {
            let mut t = data["theme"].clone();
            if !t.is_object() {
                return Err("Ошибка темы".into());
            }
            t["sonoraTheme"] = json!(1);
            save(Path::new(s(&data["path"])), &t)?;
            Ok(json!(true))
        }
        "waveform" => {
            let samples = list(&data["samples"]);
            let h = data["height"]
                .as_f64()
                .filter(|v| *v > 0.0)
                .unwrap_or(140.0);
            Ok(V::Array(
                samples
                    .chunks((samples.len() / 300).max(1))
                    .map(|chunk| {
                        let peak = chunk.iter().filter_map(V::as_f64).fold(0., f64::max);
                        json!((peak / h * 1000.).round() / 1000.)
                    })
                    .collect(),
            ))
        }
        _ => Err("Неизвестная команда".into()),
    }
}
