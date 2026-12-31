//! Settings and style templates are embedded in the desktop core.
pub mod appearance;
use super::*;
use std::sync::LazyLock;
static SCHEMA: LazyLock<V> =
    LazyLock::new(|| serde_json::from_str(include_str!("controls.json")).unwrap());
pub fn escape(t: &str) -> String {
    t.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
fn visible(it: &V, p: &V) -> bool {
    let bg = s(&p["bgMode"]);
    match it["k"].as_str().unwrap_or(s(&it["t"])) {
        "ccolors" => p["theme"] == "custom",
        "fontCustom" => p["font"] == "custom",
        "panelOpacity" => p["panelGlass"] == true,
        "bgpick" => matches!(bg, "image" | "cover"),
        "bgFit" => bg == "image",
        "videopick" => bg == "video",
        "gradpick" | "gradAngle" => bg == "gradient" || p["gradAccent"] == true,
        "gradAnim" => bg == "gradient",
        "solidColor" => bg == "solid",
        "bgBlur" => matches!(bg, "image" | "video" | "cover"),
        "bgDim" => matches!(bg, "image" | "video" | "cover" | "gradient"),
        "visOpacity" => p["visualizer"] != "off",
        _ => true,
    }
}
fn attr(v: &V) -> String {
    if v.is_number() {
        v.to_string()
    } else {
        escape(s(v))
    }
}
fn render(it: &V, data: &V) -> Result<String> {
    let p = &data["settings"];
    let kind = s(&it["t"]);
    let k = s(&it["k"]);
    let v = &p[k];
    let value = attr(v);
    Ok(match kind {
        "toggle" => format!(
            r#"<button class="toggle{}" data-set="{k}" data-type="toggle"></button>"#,
            if v == true { " on" } else { "" }
        ),
        "seg" | "select" => {
            let mut out = if kind == "seg" {
                r#"<div class="seg">"#.to_string()
            } else {
                format!(r#"<select class="field" data-set="{k}" data-type="select">"#)
            };
            for option in list(&it["o"]) {
                let val = attr(&option[0]);
                let label = attr(&option[1]);
                let active = val == value;
                if kind == "seg" {
                    out += &format!(
                        r#"<button class="{}" data-set="{k}" data-type="seg" data-val="{val}" data-number="{}">{label}</button>"#,
                        if active { "on" } else { "" },
                        option[0].is_number()
                    )
                } else {
                    out += &format!(
                        r#"<option value="{val}" {}>{label}</option>"#,
                        if active { "selected" } else { "" }
                    )
                }
            }
            out + if kind == "seg" { "</div>" } else { "</select>" }
        }
        "range" => {
            let min = it["min"].as_f64().unwrap();
            let max = it["max"].as_f64().unwrap();
            let step = &it["step"];
            let val = v.as_f64().unwrap_or(min);
            let unit = s(&it["unit"]);
            let label = if matches!(k, "zoom" | "titleScale") {
                (val * 100.).round()
            } else {
                val
            };
            let pct = (val - min) / (max - min) * 100.;
            format!(
                r#"<input type="range" class="range accent" data-set="{k}" data-type="range" data-unit="{unit}" min="{min}" max="{max}" step="{step}" value="{val}" style="--v:{pct}%"><span class="val">{label}{unit}</span>"#
            )
        }
        "text" => format!(
            r#"<input class="field" data-set="{k}" data-type="text" value="{value}" placeholder="{}">"#,
            attr(&it["ph"])
        ),
        "colors" => {
            let mut out = r#"<div class="swatches">"#.to_owned();
            for c in list(&SCHEMA["accents"]).iter().map(s) {
                out += &format!(
                    r#"<button style="background:{c}" class="{}" data-set="accent" data-type="color" data-val="{c}"></button>"#,
                    if c == value { "on" } else { "" }
                )
            }
            out + &format!(
                r#"<input type="color" value="{value}" data-set="accent" data-type="picker" title="Свой цвет"></div>"#
            )
        }
        "button" => format!(
            r#"<button class="ghost" data-btn="{}">{}</button>"#,
            attr(&it["action"]),
            attr(&it["b"])
        ),
        "buttons" => list(&it["bs"])
            .iter()
            .map(|b| {
                format!(
                    r#"<button class="ghost {}" data-btn="{}">{}</button>"#,
                    attr(&b[2]),
                    attr(&b[1]),
                    attr(&b[0])
                )
            })
            .collect(),
        "bgpick" | "videopick" => {
            let video = kind == "videopick";
            let url = if video {
                attr(&p["bgVideoUrl"])
            } else {
                attr(&p["bgImageUrl"])
            };
            let (action, clear) = if video {
                ("video", "clearvideo")
            } else {
                ("pick", "clear")
            };
            if url.is_empty() {
                return Ok(format!(
                    r#"<button class="ghost" data-bg="{action}">Выбрать…</button>"#
                ));
            }
            let preview = if video {
                r#"<span class="muted small">видео выбрано</span>"#.to_string()
            } else {
                format!(r#"<span class="bgthumb" style="background-image:url('{url}')"></span>"#)
            };
            format!(
                r#"{preview}<button class="ghost" data-bg="{action}">Заменить</button><button class="ghost" data-bg="{clear}">Убрать</button>"#
            )
        }
        "folder" => {
            let path = attr(&p["downloadDirResolved"]);
            format!(
                r#"<span class="mono" title="{path}">{path}</span><button class="ghost" data-folder="pick">Изменить</button><button class="ghost" data-folder="open">Открыть</button>"#
            )
        }
        "vk" => {
            let user = &p["vkUser"];
            if !user.is_object() {
                return Ok(r#"<button class="ghost" data-vk="login">Войти</button><button class="ghost" data-vk="token">Вставить токен</button>"#.into());
            }
            let photo = attr(&user["photo"]);
            let img = if photo.is_empty() {
                String::new()
            } else {
                format!(r#"<img src="{photo}" alt="">"#)
            };
            format!(
                r#"<span class="vkuser">{img}{}</span><button class="ghost" data-vk="open">Импорт</button><button class="ghost" data-vk="logout">Выйти</button>"#,
                attr(&user["name"])
            )
        }
        _ => return appearance::render(kind, data),
    })
}
pub fn page(data: &V) -> Result<V> {
    let p = &data["settings"];
    let filter = s(&data["filter"]).to_lowercase();
    let mut html = String::new();
    for section in list(&SCHEMA["sections"]) {
        let title = s(&section[0]);
        let icon = format!("<!--i:{}-->", s(&section[1]));
        let mut rows = String::new();
        for it in list(&section[2]) {
            let kind = s(&it["t"]);
            let label = s(&it["l"]);
            let desc = s(&it["d"]);
            let terms = match kind {
                "keys" => "горячие клавиши".into(),
                "about" => "о программе версия".into(),
                _ => format!("{label} {desc} {title}").to_lowercase(),
            };
            if !terms.contains(&filter) || !visible(it, p) {
                continue;
            }
            let control = render(it, data)?;
            if matches!(kind, "account" | "keys" | "about") {
                rows += &control;
                continue;
            }
            let attrs = if matches!(kind, "presets" | "mythemes" | "ccolors" | "uicards") {
                r#"class="set-row wide""#
            } else if !it["dep"].is_null() && p[s(&it["dep"])] != true {
                r#"class="set-row" style="opacity:.45;pointer-events:none""#
            } else {
                r#"class="set-row" style="""#
            };
            let detail = if desc.is_empty() {
                String::new()
            } else {
                format!("<span>{}</span>", escape(desc))
            };
            rows += &format!(
                r#"<div {attrs}><div class="lbl"><b>{}</b>{detail}</div><div class="ctl">{control}</div></div>"#,
                escape(label)
            )
        }
        if !rows.is_empty() {
            html += &format!(
                r#"<div class="set-sec"><h2>{icon}{}</h2>{rows}</div>"#,
                escape(title)
            )
        }
    }
    Ok(V::String(html))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn render_defaults_and_visibility() {
        let mut settings: V = serde_json::from_str(include_str!("defaults.json")).unwrap();
        settings["fileTemplate"] = json!("<img onerror=\"x\">");
        let page1 = page(&json!({"settings":settings})).unwrap();
        let body = s(&page1);
        assert!(body.contains("&lt;img onerror=&quot;x&quot;&gt;"));
        assert!(!body.contains("data-set=\"fontCustom\""));
        assert!(body.contains("data-btn=\"export\""));
        settings["font"] = json!("custom");
        let page2 = page(&json!({"settings":settings,"filter":"название шрифта"})).unwrap();
        assert!(s(&page2).contains("data-set=\"fontCustom\""));
        assert!(!s(&page2).contains("data-set=\"theme\""));
    }
}
