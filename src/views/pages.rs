//! The renderer and Rust core share HTML templates with automatic escaping. Avatar and SVG
//! slots are filled by the renderer to avoid roundtripping base64 images.
use super::*;
use minijinja::{context, Environment};
use std::sync::LazyLock;
static PAGES: LazyLock<Environment<'static>> = LazyLock::new(|| {
    let mut env = Environment::new();
    env.set_auto_escape_callback(|_| minijinja::AutoEscape::Html);
    for (name, source) in [
        ("lyrics.html", include_str!("lyrics.html")),
        ("auth.html", include_str!("auth.html")),
        ("profile.html", include_str!("profile.html")),
        ("friends.html", include_str!("friends.html")),
        ("room.html", include_str!("room.html")),
        ("people.html", include_str!("people.html")),
        ("friend-cards.html", include_str!("friend-cards.html")),
    ] {
        env.add_template(name, source)
            .expect("invalid page template")
    }
    env
});
pub fn render(view: &str, data: &V) -> Result<String> {
    let page = PAGES.get_template(&format!("{view}.html"))?;
    if matches!(view, "lyrics" | "auth") {
        return Ok(page.render(data)?);
    }
    let members = list(&data["members"]).len() as u64;
    let noun = if view == "room" {
        decline(members, ["участник", "участника", "участников"])
    } else {
        decline(num(&data["p"]["friendsCount"]), ["друг", "друга", "друзей"])
    };
    let online = list(&data["friends"])
        .iter()
        .filter(|u| u["online"] == true)
        .count();
    Ok(page
        .render(context! {noun=>noun,online=>online,own=>data["p"]["relation"]=="self",..minijinja::Value::from_serialize(data)})?)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn auth_and_lyrics_use_escaped_inputs() {
        let reg = render("auth", &json!({"reg":true,"host":"<srv>"})).unwrap();
        assert!(reg.contains("password2") && reg.contains("&lt;srv&gt;"));
        assert!(!render("auth", &json!({"reg":false}))
            .unwrap()
            .contains("password2"));
        let plain = render(
            "lyrics",
            &json!({"lyrics":{"plain":"<x>\ny","source":"test"}}),
        )
        .unwrap();
        assert!(plain.contains("&lt;x&gt;<br>y"));
        let timed = render(
            "lyrics",
            &json!({"lyrics":{"synced":[{"t":120,"l":"<x>"}]}}),
        )
        .unwrap();
        assert!(timed.contains("data-t=\"120\"") && timed.contains("&lt;x&gt;"));
        assert!(render("lyrics", &json!({})).unwrap().contains("lyrFind"));
    }
    #[test]
    fn friends_tabs_and_roles() {
        let mut data = json!({"tab":"friends","friends":[{"id":"a","name":"<Test>","slot":0,"online":true,"room":{"id":"a","count":1}}],
            "room":{"id":"b","members":[]},"me":{"id":"b"}});
        let html = render("friends", &data).unwrap();
        assert!(html.contains("&lt;Test&gt;") && html.contains("<!--i:a0-->"));
        for act in ["join", "invite", "more"] {
            assert!(html.contains(&format!("data-fa=\"{act}\"")))
        }
        data["tab"] = json!("requests");
        data["incoming"] = data["friends"].take();
        assert!(render("friends", &data)
            .unwrap()
            .contains("data-fa=\"accept\""));
        data["tab"] = json!("find");
        data["q"] = json!("q");
        data["search"] = json!([{"id":"2","relation":"friend"}]);
        assert!(render("friends", &data).unwrap().contains("disabled"));
        assert!(render("people", &data).unwrap().contains("Друг"));
    }
    #[test]
    fn profiles_and_rooms() {
        let data = json!({"p":{"relation":"self","friendsCount":22,"bio":"<img src=x>"}});
        let page = render("profile", &data).unwrap();
        assert!(page.contains("data-pf=\"edit\""));
        assert!(page.contains("22</b> друга"));
        assert!(!page.contains("<img src=x>"));
        assert!(render("room", &json!({"me":{"name":"x"}}))
            .unwrap()
            .contains("rmCode"));
        let room = json!({"me":{"id":"a"},"room":{"host":"a"},"members":[{"id":"a","slot":0},{"id":"b","slot":1}]});
        let page = render("room", &room).unwrap();
        assert!(page.contains("2 участника") && page.contains("data-mm=\"b\""));
        assert!(!page.contains("data-mm=\"a\""));
    }
}
