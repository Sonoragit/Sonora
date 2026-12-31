//! Build views without repeating the full track template or SVGs in IPC.
//! Only fixed markup is trusted. All user fields are escaped before assembly.
use super::*;
mod files;
mod pages;
use controls::escape;
use std::collections::HashSet;
use std::fmt::Write as _;

const EQ: &str = r#"<span class="eqbars"><i></i><i></i><i></i></span>"#;
const QUEUE: &str = r#"<div class="track qrow{}" draggable="true" data-key="queue" data-i="{}" data-id="{}">
    <img class="cover" loading="lazy" src="{}" alt="">
    <div class="info"><b>{}{}</b><span>{}</span></div>
    <div class="acts"><button class="icon{}" data-act="like" title="В избранное"><!--i:heart--></button>
      <button class="icon" data-act="menu" title="Ещё"><svg viewBox="0 0 24 24" class="fill"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></button>
      <button class="icon" data-act="rmq" title="Убрать из очереди"><!--i:x--></button></div>
    <span class="dur">{}</span></div>"#;
const TRACK: &str = r#"<div class="track{}" data-key="{}" data-i="{}" data-id="{}" style="animation{}">
    <div class="n"><span>{}</span><button data-act="play" title="Играть"><!--i:play--></button></div>
    <img class="cover" loading="lazy" src="{}" alt="">
    <div class="info"><b>{}{}</b>
      <span>{}</span></div>
    <div class="stats">{}</div>
    <div style="display:flex;align-items:center;gap:8px">
      <div class="acts">
        <button class="icon{}" data-act="like" title="В избранное"><!--i:heart--></button>
        <button class="icon" data-act="queue" title="В очередь"><!--i:queue--></button>
        {}
        <button class="icon" data-act="menu" title="Ещё"><svg viewBox="0 0 24 24" class="fill"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></button>
      </div>
      <span class="dur">{}</span>
    </div></div>"#;

fn esc(v: &V) -> String {
    if v.is_number() {
        v.to_string()
    } else {
        escape(s(v))
    }
}
fn duration(ms: f64) -> String {
    let secs = (ms / 1000.) as u64;
    let (h, m, s) = (secs / 3600, secs % 3600 / 60, secs % 60);
    if h == 0 {
        format!("{m}:{s:02}")
    } else {
        format!("{h}:{m:02}:{s:02}")
    }
}
fn decline(n: u64, words: [&str; 3]) -> &str {
    match (n % 10, n % 100) {
        (_, 11..=14) => words[2],
        (1, _) => words[0],
        (2..=4, _) => words[1],
        _ => words[2],
    }
}
fn count(n: u64) -> String {
    let noun = decline(n, ["трек", "трека", "треков"]);
    format!("{n} {noun}")
}
fn short(v: &V) -> String {
    let n = num(v);
    let (size, scale) = match n {
        1_000_000..=u64::MAX => (1_000_000., "M"),
        1_000..=999_999 => (1000., "K"),
        _ => return n.to_string(),
    };
    let val = n as f64 / size;
    let rounded = if val.fract() == 0.25 || val.fract() == 0.75 {
        (val * 10.).round() / 10.
    } else {
        val
    };
    format!("{}{scale}", format!("{rounded:.1}").trim_end_matches(".0"))
}
fn stats(t: &V) -> String {
    match s(&t["source"]) {
        "local" => {
            let fields = [esc(&t["album"]), esc(&t["year"])];
            let text = fields
                .iter()
                .map(String::as_str)
                .filter(|k| !k.is_empty())
                .collect::<Vec<_>>()
                .join(" · ");
            if text.is_empty() {
                escape(s(&t["path"]).rsplit(['/', '\\']).nth(1).unwrap_or(""))
            } else {
                text
            }
        }
        "vk" if s(&t["album"]).is_empty() => "ВКонтакте".into(),
        "vk" => esc(&t["album"]),
        _ => format!("▶ {} · ♥ {}", short(&t["plays"]), short(&t["likes"])),
    }
}
fn empty(text: &str, icon: &str) -> String {
    format!(r#"<div class="empty"><!--i:{icon}--><div>{text}</div></div>"#)
}
fn rows(data: &V, queue: bool) -> V {
    row_set(data, queue, list(&data["tracks"]).iter())
}
fn row_set<'a>(data: &V, queue: bool, tracks: impl ExactSizeIterator<Item = &'a V>) -> V {
    let key = esc(&data["key"]);
    let index = data["idx"].as_i64().unwrap_or(-1);
    let liked = list(&data["liked"]).iter().collect::<HashSet<_>>();
    let mut rows = Vec::with_capacity(tracks.len());
    for (i, t) in tracks.enumerate() {
        let source = s(&t["source"]);
        let mut badges = match source {
            "local" => r#"<span class="tag src">ФАЙЛ</span>"#,
            "vk" => r#"<span class="tag src vk">VK</span>"#,
            _ => "",
        }
        .to_string();
        let current = if queue {
            i as i64 == index
        } else {
            t["id"] == data["current"]
        };
        let class = if current {
            " playing"
        } else if queue && (i as i64) < index {
            " played"
        } else {
            ""
        };
        let like = if liked.contains(&t["id"]) { " on" } else { "" };
        let length = if current {
            EQ.into()
        } else {
            duration(t["duration"].as_f64().unwrap_or_default())
        };
        if queue {
            rows.push(json!([
                class,
                i,
                esc(&t["id"]),
                esc(&t["artwork"]),
                esc(&t["title"]),
                badges,
                esc(&t["artist"]),
                like,
                length
            ]));
            continue;
        }
        if t["snippet"] == true {
            badges += r#"<span class="tag">ПРЕВЬЮ</span>"#
        }
        if t["downloadable"] == true {
            badges += r#"<span class="tag free">FREE DL</span>"#
        }
        let mut artist = esc(&t["artist"]);
        if !s(&t["artistUrl"]).is_empty() {
            artist = format!(
                r#"<a href="{}" target="_blank">{artist}</a>"#,
                esc(&t["artistUrl"])
            );
        }
        if !s(&t["genre"]).is_empty() {
            artist += " · ";
            artist += &esc(&t["genre"]);
        }
        let action = if source == "local" {
            r#"<button class="icon" data-act="reveal" title="Показать в папке"><!--i:folder--></button>"#
        } else {
            r#"<button class="icon" data-act="dl" title="Скачать"><!--i:down--></button>"#
        };
        let delay = if i < 24 {
            format!("-delay:{}ms", i * 18)
        } else {
            ":none".into()
        };
        rows.push(json!([
            class,
            key,
            i,
            esc(&t["id"]),
            delay,
            i + 1,
            esc(&t["artwork"]),
            esc(&t["title"]),
            badges,
            artist,
            stats(t),
            like,
            action,
            length
        ]));
    }
    let mut out = if queue {
        json!({"template":QUEUE})
    } else {
        json!({"template":TRACK,"before":format!(r#"<div class="list" data-list="{key}">"#),"after":"</div>"})
    };
    out["rows"] = V::Array(rows);
    out
}

fn playlist(data: &V) -> V {
    let p = &data["meta"];
    let tracks = list(&data["tracks"]);
    let key = esc(&data["key"]);
    let kind = s(&p["kind"]);
    let saved = data["saved"] == true;
    let liked = p["liked"] == true;
    let likes = p["likes"] == true;
    let total = tracks.iter().filter_map(|t| t["duration"].as_f64()).sum();
    let free = tracks.iter().filter(|t| t["downloadable"] == true).count();
    let label = match kind {
        "track" => "ТРЕК",
        _ if liked => "ИЗБРАННОЕ",
        "local" => "МОЙ ПЛЕЙЛИСТ",
        "vk" => "ВКОНТАКТЕ",
        _ if likes => "ЛАЙКИ SOUNDCLOUD",
        _ => "ПЛЕЙЛИСТ",
    };
    let art = if !s(&p["artwork"]).is_empty() {
        esc(&p["artwork"])
    } else {
        esc(&data["tracks"][0]["artwork"])
    };
    let picture = cover(&art, if liked { "heart" } else { "list" }, false);
    let mut description = esc(&p["author"]);
    if !description.is_empty() {
        description += " · ";
    }
    description += &format!("{} · {}", count(tracks.len() as u64), duration(total));
    if likes {
        description += " · последние лайки, новые сверху"
    }
    let mut head = format!(
        r#"<div class="phead"><div class="bg" style="background-image:url('{art}')"></div>
    {picture}
    <div style="min-width:0"><small>{label}</small><h1>{}</h1>
      <div class="muted">{description}</div>
      <div class="btns">
        <button class="big-play" data-pl="play" data-key="{key}" title="Слушать"><!--i:play--></button>
        <button class="ghost" data-pl="shuffle" data-key="{key}">Перемешать</button>
        <button class="ghost" data-pl="queue" data-key="{key}">В очередь</button>"#,
        esc(&p["title"])
    );
    let mut button = |id: &str, text: &str| {
        let cls = if id == "delete" {
            "ghost danger"
        } else {
            "ghost"
        };
        let title = if id == "tosc" {
            r#" title="Найти эти треки на SoundCloud""#
        } else {
            ""
        };
        let _ = write!(
            head,
            r#"
        <button class="{cls}" data-pl="{id}" data-key="{key}"{title}>{text}</button>"#
        );
    };
    if kind == "playlist" && !liked {
        button(
            "save",
            if saved {
                "Удалить из библиотеки"
            } else {
                "+ В библиотеку"
            },
        )
    }
    if saved && key == "lib" {
        button("refresh", "Обновить")
    }
    if kind == "local" {
        button("rename", "Переименовать");
        button("delete", "Удалить")
    }
    if !tracks.is_empty() {
        if likes || kind == "vk" {
            button("tolocal", "+ Сохранить как мой плейлист")
        }
        if kind == "vk" {
            button("tosc", "Найти на SoundCloud")
        }
    }
    if free > 0 {
        button("dlall", &format!("Скачать доступные ({free})"))
    }
    head += "\n      </div></div></div>\n      ";
    if tracks.len() > 12 {
        head += &format!(
            r#"<div class="filter-row"><input class="field" data-filter="{key}" placeholder="Фильтр по названию или артисту"></div>"#
        )
    }
    head += &format!(
        r#"
      <div data-holder="{key}">"#
    );
    let mut result = rows(data, false);
    if tracks.is_empty() {
        head += &empty(
            if kind == "local" {
                "Добавляй треки кнопкой «+» на обложке или через меню трека."
            } else {
                "Тут пока пусто."
            },
            "note",
        );
        result["after"] = json!("</div>");
    } else {
        head += s(&result["before"]);
        result["after"] = json!("</div></div>");
    }
    result["before"] = json!(head);
    result
}

fn cover(art: &str, icon: &str, lazy: bool) -> String {
    if art.is_empty() {
        format!(r#"<div class="ph"><!--i:{icon}--></div>"#)
    } else {
        format!(
            r#"<img {}src="{art}" alt="">"#,
            if lazy { r#"loading="lazy" "# } else { "" }
        )
    }
}

fn library(data: &V, side: bool) -> String {
    let mut html = if side {
        String::new()
    } else {
        r#"<div class="head-row"><h1>Библиотека</h1><div class="sp"></div><button class="ghost" id="libNew">+ Новый плейлист</button></div>
    <p class="muted" style="margin-bottom:20px">Свои плейлисты, сохранённые с SoundCloud и избранное. Всё хранится на этом компьютере.</p>
    <div class="grid">"#.to_string()
    };
    for (i, p) in list(&data["cards"]).iter().enumerate() {
        let title = esc(&p["title"]);
        let id = esc(&p["id"]);
        let local = p["kind"] == "local";
        let fav = p["liked"] == true;
        let art = if side && fav {
            String::new()
        } else if local || !side && s(&p["artwork"]).is_empty() {
            esc(&p["first"])
        } else {
            esc(&p["artwork"])
        };
        let picture = cover(&art, if fav { "heart" } else { "list" }, false);
        let n = count(num(&p["count"]));
        if side {
            let sub = if fav {
                n
            } else if local {
                format!("Мой · {n}")
            } else if s(&p["author"]).is_empty() {
                "SoundCloud".into()
            } else {
                esc(&p["author"])
            };
            let _ = write!(
                html,
                r#"<button data-open="{id}" title="{title}">{picture}<span>{title}<small>{sub}</small></span></button>"#
            );
        } else {
            let sub = if local {
                format!("Мой плейлист · {n}")
            } else {
                n
            };
            let _ = write!(
                html,
                r#"<button class="pcard" data-open="{id}" style="animation-delay:{}ms">
      {picture}<b>{title}</b><span>{sub}</span></button>"#,
                i * 22
            );
        }
    }
    if !side {
        html += "</div>"
    }
    html
}
fn results(data: &V) -> String {
    let mut html = r#"<div class="grid">"#.to_string();
    let users = data["users"] == true;
    let class = if users { " round" } else { "" };
    for (i, p) in list(&data["cards"]).iter().enumerate() {
        let url = esc(&p["url"]);
        let picture = cover(
            &esc(&p["artwork"]),
            if users { "user" } else { "note" },
            true,
        );
        let title = esc(&p["title"]);
        let author = if users {
            format!("{} подписчиков", short(&p["followers"]))
        } else {
            esc(&p["author"])
        };
        let _ = write!(
            html,
            r#"<button class="pcard{class}" data-url="{url}" style="animation-delay:{}ms">
        {picture}
        <b>{title}</b><span>{author} · {}</span></button>"#,
            i.min(20) * 22,
            count(num(&p["count"]))
        );
    }
    html + "</div>"
}
fn downloads(data: &V) -> String {
    let mut html = String::new();
    for d in list(&data["jobs"]) {
        let done = num(&d["done"]);
        let total = num(&d["total"]);
        let pct = if d["state"] == "done" {
            100.
        } else if total != 0 {
            done as f64 / total as f64 * 100.
        } else {
            6.
        };
        let status = match s(&d["state"]) {
            "done" => {
                let note = if s(&d["note"]).is_empty() {
                    String::new()
                } else {
                    format!(" · {}", esc(&d["note"]))
                };
                format!(
                    r#"Готово · {}{note} · <button data-show="{}">Показать в папке</button>"#,
                    esc(&d["file"]),
                    esc(&d["path"])
                )
            }
            "error" => esc(&d["error"]),
            _ if d["unit"] == "seg" => format!("Собираю из частей: {done} / {total}"),
            _ if total != 0 => format!(
                "{:.1} / {:.1} МБ",
                done as f64 / 1048576.,
                total as f64 / 1048576.
            ),
            _ => "Подготовка…".to_owned(),
        };
        let _ = write!(
            html,
            r#"<div class="dl {}"><b>{}</b><span class="st">{}%</span>
      <div class="bar"><i style="width:{pct}%"></i></div><span class="st">{status}</span></div>"#,
            esc(&d["state"]),
            esc(&d["title"]),
            pct.round()
        );
    }
    html
}
pub fn renderer() -> impl FnMut(V) -> Result<V> {
    let mut files = files::Files::default();
    move |data| {
        if data["view"] == "files" {
            files.render(data)
        } else {
            render(&data)
        }
    }
}
fn render(data: &V) -> Result<V> {
    let html = match s(&data["view"]) {
        name @ ("lyrics" | "auth" | "profile" | "friends" | "room" | "people") => {
            pages::render(name, data)?
        }
        "playlist" => return Ok(playlist(data)),
        "list" => return Ok(rows(data, false)),
        "queue" => return Ok(rows(data, true)),
        "side" => library(data, true),
        "library" => library(data, false),
        "cards" => results(data),
        "downloads" => downloads(data),
        _ => return Err("Неизвестный экран".into()),
    };
    Ok(json!({"before":html}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn time_and_counts() {
        assert_eq!(duration(3721999.), "1:02:01");
        assert_eq!(duration(61000.), "1:01");
        for (n, text) in [
            (1, "1 трек"),
            (12, "12 треков"),
            (23, "23 трека"),
            (111, "111 треков"),
        ] {
            assert_eq!(count(n), text)
        }
        assert_eq!(short(&json!(1250)), "1.3K");
        assert_eq!(short(&json!(1000000)), "1M")
    }
    #[test]
    fn row_templates_and_escaping() {
        let data = json!({"tracks":[{"title":"<b>","artist":"&#x27;","id":"123","source":"local"}],"key":"lib","idx":0,"liked":["123"],"meta":{"title":"<h1>","kind":"local"}});
        for result in [playlist(&data), rows(&data, true)] {
            let row = list(&result["rows"][0]);
            assert_eq!(row.len(), s(&result["template"]).matches("{}").count());
            assert!(row.contains(&json!(" on")));
            assert!(row.contains(&json!("&lt;b&gt;")));
            assert!(row.contains(&json!("&amp;#x27;")));
            assert!(!s(&result["before"]).contains("<h1><h1>"));
        }
    }
}
