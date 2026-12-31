use super::*;
fn art(t: &V) -> String {
    fallback(s(&t["artwork_url"]), s(&t["user"]["avatar_url"])).replacen("-large.", "-t500x500.", 1)
}
fn norm(t: &V) -> V {
    let u = &t["user"];
    let dur = num(&t["full_duration"]);
    json!({"id":t["id"],"title":fallback(s(&t["title"]),"Без названия"),"artist":s(&u["username"]),
        "artistUrl":s(&u["permalink_url"]),"artwork":art(t),"duration":if dur>0{dur}else{num(&t["duration"])},
        "plays":num(&t["playback_count"]),"likes":num(&t["likes_count"]),"genre":s(&t["genre"]),
        "url":s(&t["permalink_url"]),"waveform":s(&t["waveform_url"]),
        "downloadable":t["downloadable"]==true&&t["has_downloads_left"]!=false,
        "streamable":!list(&t["media"]["transcodings"]).is_empty()&&t["policy"]!="BLOCK",
        "snippet":t["policy"]=="SNIP","created":s(&t["created_at"]).chars().take(10).collect::<String>()})
}
fn rank(c: &V, pref: &str) -> u8 {
    let f = &c["format"];
    let mime = s(&f["mime_type"]);
    let progressive = f["protocol"] == "progressive";
    if s(&c["url"]).is_empty() || !f.is_object() || (!progressive && mime.contains("ogg")) {
        return 50;
    }
    if c["snipped"] == true {
        return 40;
    }
    let mp3 = mime.contains("mpeg");
    let aac = mime.contains("mp4");
    if matches!(pref, "mp3" | "aac") {
        return 10 * u8::from(if pref == "mp3" { !mp3 } else { !aac }) + u8::from(!progressive);
    }
    2 * u8::from(!progressive)
        + if mp3 {
            0
        } else if aac {
            1
        } else {
            3
        }
}
impl Client {
    fn sc(&self, path: &str, params: V) -> Result<V> {
        self.ask("sc", json!([path, params]))
    }
    fn full_tracks(&self, items: &[V]) -> Result<Vec<V>> {
        let mut have = HashMap::new();
        let mut missing = Vec::new();
        for t in items {
            let id = string(&t["id"]);
            if s(&t["title"]).is_empty() {
                missing.push(id)
            } else {
                have.insert(id, norm(t));
            }
        }
        for chunk in missing.chunks(50) {
            let response = self.sc("/tracks", json!({"ids":chunk.join(",")}))?;
            for t in list(&response) {
                have.insert(string(&t["id"]), norm(t));
            }
        }
        Ok(items
            .iter()
            .filter_map(|t| have.get(&string(&t["id"])).cloned())
            .collect())
    }
    fn search(&self, a: &V) -> Result<V> {
        let kind = s(&a["type"]);
        let route = match kind {
            "users" => "users",
            "playlists" => "playlists_without_albums",
            "albums" => "albums",
            _ => "tracks",
        };
        let result = self.sc(
            &format!("/search/{route}"),
            json!({"q":s(&a["q"]),"limit":30,"offset":num(&a["offset"])}),
        )?;
        let mut items = vec![];
        for t in list(&result["collection"]) {
            let item = match route {
                "tracks" if t["kind"] != "track" => continue,
                "tracks" => norm(t),
                "users" => {
                    json!({"id":t["id"],"title":t["username"],"author":([s(&t["city"]),s(&t["country_code"])].into_iter().filter(|x|!x.is_empty()).collect::<Vec<_>>().join(", ")),
                    "url":t["permalink_url"],"artwork":s(&t["avatar_url"]).replace("-large.","-t500x500."),"count":num(&t["track_count"]),"followers":num(&t["followers_count"])})
                }
                _ => {
                    json!({"id":t["id"],"title":t["title"],"author":s(&t["user"]["username"]),"url":t["permalink_url"],
                    "artwork":fallback(&art(t),&art(&t["tracks"][0])),"count":num(&t["track_count"])})
                }
            };
            items.push(item)
        }
        if a["best"] == true {
            return Ok(playlist::best(s(&a["q"]), &items));
        }
        Ok(json!({"items":items,"more":!s(&result["next_href"]).is_empty()}))
    }
    fn collect(&self, id: &str, limit: usize, route: &str) -> Result<Vec<V>> {
        let mut out = vec![];
        let mut seen = HashSet::new();
        let mut path = format!("/users/{id}/{route}");
        for page in 0..30 {
            let res = self.sc(
                &path,
                if page == 0 {
                    json!({"limit":200,"linked_partitioning":1})
                } else {
                    json!({})
                },
            )?;
            for item in list(&res["collection"]) {
                let t = if item["track"].is_object() {
                    &item["track"]
                } else if route == "likes" && item["kind"] == "track" {
                    item
                } else {
                    continue;
                };
                if !t["id"].is_null() && seen.insert(string(&t["id"])) {
                    out.push(t.clone())
                }
                if out.len() >= limit {
                    return Ok(out);
                }
            }
            path = s(&res["next_href"]).to_owned();
            if !path.starts_with("https://api-v2.soundcloud.com/") {
                break;
            }
        }
        Ok(out)
    }
    fn likes(&self, url: &str, limit: u64) -> Result<V> {
        let raw = url.trim();
        let user = if Regex::new(r"^@?[a-zA-Z0-9_.-]+$")?.is_match(raw) {
            raw.trim_start_matches('@')
        } else {
            Regex::new(r"(?i)^(?:https?://)?(?:www\.|m\.)?soundcloud\.com/([^/?#]+)")?
                .captures(raw)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str())
                .ok_or("Вставь ссылку на профиль или лайки SoundCloud.")?
        };
        if matches!(
            user.to_ascii_lowercase().as_str(),
            "discover" | "search" | "you" | "stream" | "upload" | "charts"
        ) {
            return Err("Это не ссылка на профиль SoundCloud.".into());
        }
        let profile = format!("https://soundcloud.com/{user}");
        let u = self.sc("/resolve", json!({"url":profile}))?;
        if u["kind"] != "user" {
            return Err("Профиль не найден. Проверь ссылку.".into());
        }
        let id = string(&u["id"]);
        let limit = if limit == 0 {
            500
        } else {
            limit.clamp(10, 1000)
        } as usize;
        let items = self
            .collect(&id, limit, "track_likes")
            .or_else(|_| self.collect(&id, limit, "likes"))?;
        let name = s(&u["username"]);
        if items.is_empty() {
            return Err(format!(
                "{}: лайков нет или они скрыты.",
                fallback(name, "У пользователя")
            )
            .into());
        }
        let mut base = format!(
            "{}/likes",
            fallback(s(&u["permalink_url"]), &profile).trim_end_matches('/')
        );
        if limit != 500 {
            base.push_str(&format!("?n={limit}"))
        }
        Ok(
            json!({"kind":"playlist","likes":true,"id":format!("likes{id}"),"title":format!("Лайки {}",fallback(name,user)),
            "author":name,"url":base,"artwork":art(&u),"tracks":self.full_tracks(&items)?,"total":num(&u["likes_count"])}),
        )
    }
    fn resolve(&self, url: &str, default_limit: u64) -> Result<V> {
        if !Regex::new(r"(?i)^https?://(?:www\.|m\.|on\.)?soundcloud\.(?:com|app\.goo\.gl)(?:/|$)")?
            .is_match(url)
        {
            return Err("Вставьте ссылку на soundcloud.com.".into());
        }
        if Regex::new(
            r"(?i)^https?://(?:www\.|m\.)?soundcloud\.com/[^/?#]+/likes(?:/tracks)?/?(?:[?#]|$)",
        )?
        .is_match(url)
        {
            let limit = Regex::new(r"[?&]n=([0-9]+)")?
                .captures(url)
                .and_then(|m| m[1].parse().ok())
                .unwrap_or(default_limit);
            return self.likes(url, limit);
        }
        let obj = self.sc("/resolve", json!({"url":url.split('?').next()}))?;
        let id = string(&obj["id"]);
        let user = s(&obj["username"]);
        let author = s(&obj["user"]["username"]);
        let link = fallback(s(&obj["permalink_url"]), url);
        match s(&obj["kind"]) {
            "track" => Ok(
                json!({"kind":"track","id":format!("t{id}"),"title":obj["title"],"author":author,"tracks":[norm(&obj)],"artwork":art(&obj),"url":link}),
            ),
            "playlist" => {
                let items = self.full_tracks(list(&obj["tracks"]))?;
                Ok(
                    json!({"kind":"playlist","id":obj["id"],"title":fallback(s(&obj["title"]),"Плейлист"),"author":author,
                    "url":link,"artwork":fallback(&art(&obj),items.first().map_or("",|x|s(&x["artwork"]))),"tracks":items}),
                )
            }
            "user" => {
                let r = self.sc(&format!("/users/{id}/tracks"), json!({"limit":80}))?;
                Ok(
                    json!({"kind":"playlist","id":format!("u{id}"),"title":format!("Треки {user}"),"author":user,"url":link,
                    "artwork":art(&obj),"tracks":list(&r["collection"]).iter().map(norm).collect::<Vec<_>>()}),
                )
            }
            _ => Err("Эта ссылка не ведёт на трек, плейлист или профиль.".into()),
        }
    }
    fn stream(&self, arg: &V, pref: &str) -> Result<V> {
        let id = if arg.is_object() { &arg["id"] } else { arg };
        let track = self.ask("track", id.clone())?;
        let skip = num(&arg["skip"]) as usize;
        let mut options = list(&track["media"]["transcodings"])
            .iter()
            .filter(|c| rank(c, pref) < 50)
            .collect::<Vec<_>>();
        options.sort_by_key(|c| rank(c, pref));
        for (index, c) in options.iter().enumerate().skip(skip) {
            let Ok(res) = self.sc(
                s(&c["url"]),
                json!({"track_authorization":s(&track["track_authorization"])}),
            ) else {
                continue;
            };
            if !s(&res["url"]).is_empty() {
                return Ok(
                    json!({"url":res["url"],"hls":c["format"]["protocol"]=="hls","mime":c["format"]["mime_type"],"index":index,"total":options.len()}),
                );
            }
        }
        Err(if skip > 0 {
            "Не удалось воспроизвести трек ни в одном формате."
        } else {
            "Этот трек нельзя воспроизвести в вашем регионе."
        }
        .into())
    }
    pub(super) fn sc_command(&self, op: &str, a: &V, settings: &V) -> Result<V> {
        match op {
            "search" => self.search(a),
            "resolve" => self.resolve(s(a).trim(), num(&settings["likesCount"])),
            "likes" => self.likes(s(&a["url"]), num(&a["limit"])),
            "stream" => self.stream(a, s(&settings["quality"])),
            _ => Err("Неизвестная команда".into()),
        }
    }
}
