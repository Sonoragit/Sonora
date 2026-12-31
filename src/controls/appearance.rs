use super::*;
use minijinja::{context, Environment};

static STYLE: LazyLock<V> =
    LazyLock::new(|| serde_json::from_str(include_str!("appearance.json")).unwrap());
static LAYOUT: LazyLock<Environment<'static>> = LazyLock::new(|| {
    let mut env = Environment::new();
    env.set_auto_escape_callback(|_| minijinja::AutoEscape::Html);
    for (name, source) in [
        ("extra", include_str!("extra.html")),
        ("preview", include_str!("preview.html")),
        ("account", include_str!("account.html")),
    ] {
        env.add_template(name, source)
            .expect("invalid settings template");
    }
    env
});

// Do not copy tokens, folders, window positions, or server addresses to
// themes, even if a manually edited theme file supplied these fields.
pub fn values(input: &V) -> V {
    let mut out = json!({});
    for key in list(&STYLE["style_keys"]).iter().map(s) {
        if let Some(value) = input.get(key) {
            out[key] = value.clone();
        }
    }
    out
}

pub fn select(data: &V) -> Result<V> {
    let current = &data["settings"];
    let item = match s(&data["kind"]) {
        "preset" => data["index"]
            .as_u64()
            .and_then(|i| STYLE["presets"].get(i as usize)),
        "user" => Some(&data["item"]),
        "save" => return Ok(json!({"name":data["name"],"values":values(current)})),
        _ => None,
    }
    .filter(|item| item["values"].is_object())
    .ok_or("Стиль не найден")?;
    let mut patch = values(&item["values"]);
    if (patch["bgMode"] == "image" && s(&current["bgImageUrl"]).is_empty())
        || (patch["bgMode"] == "video" && s(&current["bgVideoUrl"]).is_empty())
    {
        patch["bgMode"] = json!("cover");
    }
    Ok(json!({"name":item["name"],"values":patch}))
}

pub(super) fn render(kind: &str, data: &V) -> Result<String> {
    let prefs = &data["settings"];
    let (page, fields) = match kind {
        "account" => ("account", context! {account=>data["account"]}),
        "uicards" => (
            "preview",
            context! {modes=>STYLE["ui_kinds"],ui=>prefs["ui"],track=>data["track"]},
        ),
        "presets" | "mythemes" => {
            let themes = if kind == "presets" {
                &STYLE["presets"]
            } else {
                &prefs["userThemes"]
            };
            (
                "extra",
                context! {kind,themes,backgrounds=>STYLE["theme_bg"]},
            )
        }
        "keys" => ("extra", context! {kind,shortcuts=>STYLE["keys"]}),
        "about" => ("extra", context! {kind,version=>prefs["version"]}),
        "dstatus" => ("extra", context! {kind,discord=>data["discord"]}),
        "kcolor" | "ccolors" | "gradpick" => (
            "extra",
            context! {kind,solid=>prefs["solidColor"],labels=>STYLE["ccolors"],colors=>data["colors"],gradient=>list(&data["gradient"])},
        ),
        _ => return Err(format!("Неизвестный элемент настроек: {kind}").into()),
    };
    Ok(LAYOUT.get_template(page)?.render(fields)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_appearance_can_be_imported_or_exported() {
        let input = json!({"theme":"light","vkToken":"secret","accHost":true,"downloadDir":"/tmp","bgMode":"image"});
        let save = select(&json!({"kind":"save","name":"mine","settings":input})).unwrap();
        assert_eq!(save["values"], json!({"theme":"light","bgMode":"image"}));
        let applied = select(&json!({"kind":"user","item":{"values":input}})).unwrap();
        assert_eq!(applied["values"], json!({"theme":"light","bgMode":"cover"}));
        let preset = select(&json!({"kind":"preset","index":0})).unwrap();
        assert_eq!(preset["values"]["accent"], "#c056ff");
        assert!(select(&json!({"kind":"preset","index":999})).is_err());
    }
    #[test]
    fn templates_escape_profile_theme_and_track() {
        let data = json!({"settings":{"userThemes":[{"name":"<Test>","values":{}}]},
            "track":{"title":"<Test>","artist":"X"},
            "account":{"server":"http://localhost","me":{"name":"<Test>"},"host":{"on":true,"share":true,"addrs":["http://localhost"]}}});
        for k in ["account", "mythemes", "uicards"] {
            let html = render(k, &data).unwrap();
            assert!(html.contains("&lt;Test&gt;") && !html.contains("<Test>"));
        }
        assert!(render("account", &data)
            .unwrap()
            .contains("data-acc=\"logout\""));
        assert!(render("keys", &data)
            .unwrap()
            .contains("<kbd>Ctrl</kbd> + <kbd>F</kbd> или "));
    }
}
