use super::*;
fn thumb(obj: &V) -> &str {
    let t = if obj["thumb"].is_object() {
        &obj["thumb"]
    } else if obj["thumbs"][0].is_object() {
        &obj["thumbs"][0]
    } else {
        obj
    };
    ["photo_600", "photo_300", "photo_270", "photo_135"]
        .iter()
        .map(|&k| s(&t[k]))
        .find(|v| !v.is_empty())
        .unwrap_or_default()
}
fn authors(info: &V) -> String {
    list(&info["main_artists"])
        .iter()
        .map(|a| s(&a["name"]))
        .collect::<Vec<_>>()
        .join(", ")
}
fn suffix(key: &str) -> String {
    if key.is_empty() {
        String::new()
    } else {
        format!("_{key}")
    }
}
fn norm(t: &V) -> V {
    let key = format!("{}_{}", string(&t["owner_id"]), string(&t["id"]));
    json!({"id":format!("vk{key}"),"source":"vk","vkId":format!("{key}{}",suffix(s(&t["access_key"]))),
        "title":fallback(s(&t["title"]),"Без названия"),"artist":s(&t["artist"]),"album":s(&t["album"]["title"]),
        "artistUrl":"","artwork":thumb(&t["album"]),"duration":num(&t["duration"]).saturating_mul(1000),
        "plays":0,"likes":0,"genre":"","url":format!("https://vk.com/audio{key}"),"waveform":"",
        "downloadable":false,"streamable":t["content_restricted"]!=true&&num(&t["content_restricted"])==0,"snippet":false,"created":""})
}
impl Client {
    fn vk(&self, method: &str, params: V) -> Result<V> {
        self.ask("vk", json!([method, params]))
    }
    fn all(&self, mut params: V) -> Result<Vec<V>> {
        let mut tracks = vec![];
        while tracks.len() < 10000 {
            params["count"] = json!(1000);
            params["offset"] = json!(tracks.len());
            let r = self.vk("audio.get", params.clone())?;
            let items = list(&r["items"]);
            if items.is_empty() {
                break;
            }
            tracks.extend(items.iter().map(norm));
            if tracks.len() >= num(&r["count"]) as usize {
                break;
            }
        }
        Ok(tracks)
    }
    fn vk_playlist(&self, owner: &str, id: &str, key: &str) -> Result<V> {
        let mut params = json!({"owner_id":owner,"playlist_id":id});
        if !key.is_empty() {
            params["access_key"] = json!(key)
        }
        let info = self
            .vk("audio.getPlaylistById", params.clone())
            .unwrap_or_default();
        params.as_object_mut().unwrap().remove("playlist_id");
        params["album_id"] = json!(id);
        let tracks = self.all(params)?;
        let cover = fallback(thumb(&info["photo"]), thumb(&info));
        Ok(
            json!({"kind":"vk","id":format!("vkpl{owner}_{id}"),"title":fallback(s(&info["title"]),"Плейлист ВКонтакте"),"author":authors(&info),
            "artwork":fallback(cover,tracks.first().map_or("",|x|s(&x["artwork"]))),"tracks":tracks,"vk":format!("https://vk.com/music/playlist/{owner}_{id}{}",suffix(key))}),
        )
    }
    fn vk_resolve(&self, url: &str) -> Result<V> {
        if !Regex::new(r"(?i)(?:^|//|\.)vk\.(com|ru)/|audio_playlist|music/(playlist|album)")?
            .is_match(url)
        {
            return Err("Вставь ссылку на vk.com.".into());
        }
        if let Some(m) = Regex::new(
            r"(?i)(?:audio_playlist|music/(?:playlist|album)/)(-?\d+)_(\d+)(?:[_/]([a-z0-9]+))?",
        )?
        .captures(url)
        {
            return self.vk_playlist(&m[1], &m[2], m.get(3).map_or("", |v| v.as_str()));
        }
        if let Some(m) = Regex::new(r"(?i)audio(-?\d+_\d+(?:_[a-z0-9]+)?)")?.captures(url) {
            let response = self.vk("audio.getById", json!({"audios":&m[1]}))?;
            let tracks = list(&response).iter().map(norm).collect::<Vec<_>>();
            let t = tracks.first().ok_or("Трек недоступен.")?;
            return Ok(
                json!({"kind":"vk","id":format!("vkt{}",&m[1]),"title":t["title"],"author":t["artist"],"artwork":t["artwork"],"tracks":tracks,"vk":url}),
            );
        }
        let (owner, title) = if let Some(m) = Regex::new(r"audios(-?\d+)")?.captures(url) {
            (m[1].to_owned(), "Аудиозаписи".to_owned())
        } else if let Some(m) = Regex::new(r"(?i)vk\.(?:com|ru)/([a-z0-9_.]+)")?.captures(url) {
            let r = self.vk("utils.resolveScreenName", json!({"screen_name":&m[1]}))?;
            let id = string(&r["object_id"]);
            if id.is_empty() {
                return Err("Страница не найдена.".into());
            }
            (
                if r["type"] == "user" {
                    id
                } else {
                    format!("-{id}")
                },
                format!("Аудиозаписи {}", &m[1]),
            )
        } else {
            return Err(
                "Эта ссылка не ведёт на плейлист, альбом, трек или страницу ВКонтакте.".into(),
            );
        };
        Ok(
            json!({"kind":"vk","id":format!("vka{owner}"),"title":title,"author":"","artwork":"","tracks":self.all(json!({"owner_id":owner}))?,"vk":url}),
        )
    }
    pub(super) fn vk_command(&self, op: &str, a: &V, user: &V) -> Result<V> {
        match op {
            "vkMy" => Ok(
                json!({"kind":"vk","id":"vkmy","title":"Мои аудиозаписи","author":user["name"],"artwork":user["photo"],
                "tracks":self.all(json!({"owner_id":user["id"]}))?,"vk":format!("https://vk.com/audios{}",string(&user["id"]))}),
            ),
            "vkPlaylists" => {
                let owner = if a.is_null() { &user["id"] } else { a };
                let r = self.vk("audio.getPlaylists", json!({"owner_id":owner,"count":200}))?;
                Ok(V::Array(list(&r["items"]).iter().map(|p|json!({"id":p["id"],"owner_id":p["owner_id"],"access_key":s(&p["access_key"]),
                    "title":fallback(s(&p["title"]),"Плейлист"),"author":fallback(&authors(p),if p["original"].is_object(){"Добавленный"}else{"Мой"}),
                    "count":num(&p["count"]),"artwork":fallback(thumb(&p["photo"]),thumb(p))})).collect()))
            }
            "vkPlaylist" => self.vk_playlist(
                &string(&a["owner_id"]),
                &string(&a["id"]),
                s(&a["access_key"]),
            ),
            "vkSearch" => {
                let r = self.vk(
                    "audio.search",
                    json!({"q":a,"count":200,"auto_complete":1,"sort":2}),
                )?;
                Ok(
                    json!({"kind":"vk","id":"vksearch","title":format!("Поиск ВКонтакте: {}",s(a)),"author":"","artwork":"","tracks":list(&r["items"]).iter().map(norm).collect::<Vec<_>>()}),
                )
            }
            "vkResolve" => self.vk_resolve(s(a).trim()),
            _ => Err("Неизвестная команда".into()),
        }
    }
}
