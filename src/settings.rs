use super::*;
use desktop::{digest, extension, media};
const DEFAULTS: &str = include_str!("defaults.json");
fn normalize(input: V, reset: bool) -> Result<V> {
    let defaults: V = serde_json::from_str(DEFAULTS)?;
    let mut result = defaults.clone();
    if let V::Object(obj) = input {
        for (k, v) in obj {
            if !reset
                || matches!(
                    k.as_str(),
                    "client_id"
                        | "bounds"
                        | "bgImage"
                        | "bgStamp"
                        | "bgVideo"
                        | "bgVideoStamp"
                        | "userThemes"
                        | "vkToken"
                        | "vkUser"
                        | "accServer"
                        | "accHost"
                        | "accShare"
                        | "accPort"
                        | "accSkip"
                )
            {
                result[k] = v
            }
        }
    }
    if result.as_object_mut().unwrap().remove("compact") == Some(V::Bool(true)) {
        result["density"] = json!("compact")
    }
    if result["quality"] == "opus" {
        result["quality"] = json!("auto")
    }
    for k in ["bgImage", "bgVideo"] {
        if !Path::new(s(&result[k])).is_file() {
            result[k] = json!("")
        }
    }
    if !(2..=5).contains(&list(&result["gradColors"]).len()) {
        result["gradColors"] = defaults["gradColors"].clone()
    }
    if !result["userThemes"].is_array() {
        result["userThemes"] = json!([])
    }
    if list(&result["eq"]).len() != 10 {
        result["eq"] = defaults["eq"].clone()
    }
    Ok(result)
}
pub fn init(dir: &Path, old: &Path) -> Result<V> {
    if !dir.join("settings.json").exists() && old.is_dir() {
        for file in ["library.json", "state.json", "settings.json"] {
            let target = dir.join(file);
            if !target.exists() && old.join(file).is_file() {
                fs::copy(old.join(file), target)?;
            }
        }
    }
    let settings = normalize(read(&dir.join("settings.json")).unwrap_or_default(), false)?;
    let account = read(&dir.join("account.json"))
        .ok()
        .filter(V::is_object)
        .unwrap_or_else(|| json!({"token":"","user":null}));
    Ok(json!({"settings":settings,"account":account}))
}
pub fn reset(input: V) -> Result<V> {
    normalize(input, true)
}
fn kind(ext: &str) -> Result<&'static str> {
    match ext {
        "mp4" | "webm" | "mkv" | "mov" | "m4v" => Ok("video"),
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp" => Ok("image"),
        _ => Err("Это не картинка и не видео.".into()),
    }
}
pub fn cover(dir: &Path, src: &Path) -> Result<V> {
    let ext = extension(src);
    if kind(&ext)? != "image" {
        return Err("Нужна картинка".into());
    }
    let covers = dir.join("covers");
    fs::create_dir_all(&covers)?;
    let hash = digest(&format!("{}{}", src.display(), now()));
    let dst = covers.join(format!("u{}.{ext}", &hash[..15]));
    fs::copy(src, &dst)?;
    Ok(json!(media(&dst.to_string_lossy())))
}
pub fn background(dir: &Path, input: &V) -> Result<V> {
    let src = Path::new(s(&input["path"]));
    let ext = extension(src);
    let clear = input["clear"].is_string();
    let mode = if clear {
        s(&input["clear"])
    } else {
        kind(&ext)?
    };
    let (base, key, stamp, limit) = match mode {
        "image" => ("background", "bgImage", "bgStamp", 40),
        "video" => ("background-video", "bgVideo", "bgVideoStamp", 400),
        _ => return Err("Неверный формат фона".into()),
    };
    let mut patch = json!({});
    let dst = dir.join(format!("{base}.{ext}"));
    if clear {
        patch[key] = json!("");
        if input["mode"] == mode {
            patch["bgMode"] = json!("cover")
        }
    } else {
        let meta = src.metadata()?;
        if !meta.is_file() || meta.len() > limit * 1024 * 1024 {
            return Err(format!("Файл слишком большой (больше {limit} МБ).").into());
        }
        let tmp = dir.join(format!("{base}.tmp"));
        fs::copy(src, &tmp)?;
        fs::rename(tmp, &dst)?;
        patch[key] = json!(dst);
        patch[stamp] = json!(now());
        patch["bgMode"] = json!(mode);
    }
    // Only the app's own managed media files are eligible for removal.
    for entry in fs::read_dir(dir)?.flatten() {
        let path = entry.path();
        if path != dst
            && path.file_stem().and_then(|v| v.to_str()) == Some(base)
            && kind(&extension(&path)).ok() == Some(mode)
        {
            let _ = fs::remove_file(path);
        }
    }
    Ok(patch)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migrate_and_reset() {
        let old = json!({"compact":true,"quality":"opus","gradColors":["red","blue"],"eq":[0],"accPort":12345,"theme":"dark"});
        let normalized = normalize(old, false).unwrap();
        assert_eq!(normalized["quality"], "auto");
        assert_eq!(normalized["density"], "compact");
        assert_eq!(list(&normalized["eq"]).len(), 10);
        assert_eq!(list(&normalized["gradColors"]).len(), 2);
        let fresh = reset(normalized).unwrap();
        assert_eq!(fresh["accPort"], 12345);
        assert_eq!(fresh["theme"], "warm")
    }
}
