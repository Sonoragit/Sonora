//! Native transport for the same catalog and transcoding logic as the IPC client.
//! Run on a worker, never on a GTK or streaming thread.
use super::*;
use reqwest::{Client as Http, Url};
use std::time::Duration;

#[derive(Clone)]
pub(crate) struct Transport {
    http: Http,
    runtime: Arc<tokio::runtime::Runtime>,
    client_id: String,
    vk_token: Arc<String>,
}

fn fold(text: &str) -> String {
    use icu_normalizer::DecomposingNormalizer;
    use std::sync::LazyLock;
    static MARKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{M}").unwrap());
    // Keep Cyrillic ё and й intact, as in the original renderer.
    let nfkd = DecomposingNormalizer::new_nfkd();
    let mut result = String::new();
    for ch in text.chars() {
        if ('\u{400}'..='\u{4ff}').contains(&ch) {
            result.push(ch)
        } else {
            result.extend(nfkd.normalize_iter(std::iter::once(ch)))
        }
    }
    MARKS.replace_all(&result, "").into_owned()
}

fn trusted(url: &Url, domain: &str) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.host_str().is_some_and(|h| {
            h == domain || h.strip_suffix(domain).is_some_and(|p| p.ends_with('.'))
        })
}

pub(crate) fn media_url(raw: &str) -> Result<Url> {
    let url = Url::parse(raw)?;
    if trusted(&url, "sndcdn.com")
        || trusted(&url, "soundcloud.cloud")
        || trusted(&url, "soundcloud.com")
    {
        Ok(url)
    } else {
        Err("Неверный адрес медиа SoundCloud".into())
    }
}

pub(crate) fn vk_url(raw: &str) -> Result<Url> {
    let url = Url::parse(raw)?;
    if [
        "vk.com",
        "vkuseraudio.net",
        "vkuseraudio.com",
        "vkuseraudio.ru",
        "vk-cdn.net",
        "userapi.com",
        "vkuserphoto.ru",
        "vk.ru",
    ]
    .iter()
    .any(|d| trusted(&url, d))
    {
        Ok(url)
    } else {
        Err("Неизвестный адрес ВКонтакте".into())
    }
}

fn endpoint(route: &str, params: &V, key: &str) -> Result<Url> {
    let mut url = Url::parse("https://api-v2.soundcloud.com/")?.join(route)?;
    if !trusted(&url, "soundcloud.com") || key.trim().is_empty() {
        return Err("Проверьте адрес и client_id SoundCloud в настройках".into());
    }
    let old = url
        .query_pairs()
        .into_owned()
        .filter(|(k, _)| k != "client_id")
        .collect::<Vec<_>>();
    url.set_query(None);
    url.set_fragment(None);
    let mut query = url.query_pairs_mut();
    query.extend_pairs(old);
    if let Some(fields) = params.as_object() {
        for (k, v) in fields {
            if k != "client_id" && !v.is_null() {
                query.append_pair(k, &string(v));
            }
        }
    }
    query.append_pair("client_id", key);
    drop(query);
    Ok(url)
}

impl Transport {
    pub fn new(client_id: String, vk_token: &str) -> Result<Self> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(1)
            .enable_all()
            .build()?;
        let http = Http::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(20))
            .pool_max_idle_per_host(2)
            .user_agent("Sonora/1.0")
            .build()?;
        Ok(Self {
            http,
            runtime: Arc::new(runtime),
            client_id,
            vk_token: Arc::new(vk_token.to_string()),
        })
    }
    pub fn set_id(&mut self, id: String) {
        self.client_id = id;
    }
    fn get(&self, url: Url, limit: usize) -> Result<Vec<u8>> {
        self.runtime.block_on(async {
            let mut r = self
                .http
                .get(url)
                .send()
                .await
                .map_err(|e| e.without_url())?;
            if !r.status().is_success() {
                return Err(match r.status().as_u16() {
                    401 | 403 => "SoundCloud отказал в доступе. Проверьте client_id.".into(),
                    429 => "Лимит SoundCloud. Повторите через минуту.".into(),
                    code => format!("SoundCloud HTTP {code}").into(),
                });
            }
            let mut bytes = Vec::new();
            while let Some(chunk) = r.chunk().await.map_err(|e| e.without_url())? {
                if bytes.len() + chunk.len() > limit {
                    return Err("Слишком большой ответ SoundCloud".into());
                }
                bytes.extend_from_slice(&chunk);
            }
            Ok(bytes)
        })
    }
    pub fn artwork(&self, url: &str) -> Result<Vec<u8>> {
        self.get(media_url(url).or_else(|_| vk_url(url))?, 4 * 1024 * 1024)
    }
    fn vk(&self, method: &str, params: &V) -> Result<V> {
        if self.vk_token.is_empty() {
            return Err("Нет сохранённого входа ВКонтакте".into());
        }
        if !matches!(
            method,
            "audio.search"
                | "audio.get"
                | "audio.getById"
                | "audio.getPlaylists"
                | "audio.getPlaylistById"
                | "utils.resolveScreenName"
        ) {
            return Err("Неизвестный метод ВКонтакте".into());
        }
        let mut fields = form_urlencoded::Serializer::new(String::new());
        if let Some(obj) = params.as_object() {
            for (k, v) in obj {
                fields.append_pair(k, &string(v));
            }
        }
        fields
            .append_pair("access_token", &self.vk_token)
            .append_pair("v", "5.131")
            .append_pair("lang", "ru");
        let body = fields.finish();
        let data = self.runtime.block_on(async {
            let mut r = self
                .http
                .post(format!("https://api.vk.com/method/{method}"))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .body(body)
                .send()
                .await?
                .error_for_status()?;
            let mut data = Vec::new();
            while let Some(bytes) = r.chunk().await? {
                if data.len() + bytes.len() > 16 * 1024 * 1024 {
                    return Err::<Vec<u8>, Box<dyn std::error::Error>>(
                        "Слишком большой ответ ВКонтакте".into(),
                    );
                }
                data.extend_from_slice(&bytes);
            }
            Ok(data)
        })?;
        let mut r: V = serde_json::from_slice(&data)?;
        if r["response"].is_null() {
            return Err(format!(
                "ВКонтакте не вернул данные (код {})",
                num(&r["error"]["error_code"])
            )
            .into());
        }
        Ok(r["response"].take())
    }
    pub fn vk_stream(&self, id: &str) -> Result<V> {
        let r = self.vk("audio.getById", &json!({"audios":id}))?;
        let link = s(&r[0]["url"]);
        if link.is_empty() {
            return Err("Трек недоступен во ВКонтакте".into());
        }
        Ok(json!({"url":vk_url(link)?.as_str(),"source":"vk"}))
    }
    pub fn lyrics(&self, dir: &Path, track: &V) -> Result<V> {
        Client::Native(self.clone()).lyrics(dir, &json!({"track":track}))
    }
    fn catalog(&self, source: &str, raw: &str) -> Result<V> {
        let url = Url::parse(raw)?;
        if !trusted(
            &url,
            if source == "lrclib" {
                "lrclib.net"
            } else {
                "genius.com"
            },
        ) {
            return Err("Неизвестный каталог".into());
        }
        let body = self.get(url, 4 * 1024 * 1024)?;
        if source == "page" {
            return Ok(V::String(String::from_utf8(body)?));
        }
        let value: V = serde_json::from_slice(&body)?;
        let index = source == "index";
        let rows = if index {
            list(&value["response"]["sections"])
                .iter()
                .find(|r| r["type"] == "song")
                .map_or(&[][..], |section| list(&section["hits"]))
        } else {
            list(&value)
        };
        let items = rows
            .iter()
            .filter_map(|row| {
                let mut r = if index { &row["result"] } else { row }.clone();
                if !r.is_object() {
                    return None;
                }
                r["matchTitle"] = json!(fold(s(&r[if index { "title" } else { "trackName" }])));
                let artist = if index {
                    fallback(s(&r["artist_names"]), s(&r["primary_artist"]["name"]))
                } else {
                    s(&r["artistName"])
                };
                r["matchArtist"] = json!(fold(artist));
                Some(r)
            })
            .collect();
        Ok(V::Array(items))
    }
    pub(super) fn ask(&self, op: &str, args: V) -> Result<V> {
        let url = match op {
            "normalize" => {
                return Ok(V::Array(
                    list(&args)
                        .iter()
                        .map(|v| json!({"a":fold(s(&v["a"])),"t":fold(s(&v["t"]))}))
                        .collect(),
                ))
            }
            "catalog" => {
                return Ok(V::Array(
                    list(&args["urls"])
                        .iter()
                        .map(|url| match self.catalog(s(&args["source"]), s(url)) {
                            Ok(value) => json!({"answered":true,"value":value}),
                            Err(_) => json!({"answered":false}),
                        })
                        .collect(),
                ))
            }
            "vk" => return self.vk(s(&args[0]), &args[1]),
            "sc" => endpoint(s(&args[0]), &args[1], &self.client_id)?,
            "track" => endpoint(
                &format!("/tracks/{}", string(&args).parse::<u64>()?),
                &V::Null,
                &self.client_id,
            )?,
            _ => return Err("Неизвестный запрос".into()),
        };
        Ok(serde_json::from_slice(&self.get(url, 12 * 1024 * 1024)?)?)
    }
    pub fn command(&self, op: &str, arg: &V, settings: &V) -> Result<V> {
        let client = Client::Native(self.clone());
        if op.starts_with("vk") {
            client.vk_command(op, arg, &settings["vkUser"])
        } else {
            client.sc_command(op, arg, settings)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn normalize_catalog_text() {
        assert_eq!(fold("Ёжик, май • Café"), "Ёжик, май • Cafe");
    }
    #[test]
    fn restrict_catalog_and_media_hosts() {
        for route in [
            "//example.com",
            "http://soundcloud.com",
            "https://badSoundCloud.com",
            "https://soundcloud.com:8080",
            "https://soundcloud.com@bad.test",
        ] {
            assert!(endpoint(route, &V::Null, "test").is_err());
        }
        assert!(media_url("https://cf-hls-media.sndcdn.com/path").is_ok());
        assert!(media_url("file:///etc/hosts").is_err());
        assert!(media_url("https://sndcdn.com.example.com").is_err());
    }
    #[test]
    fn catalog_encodes_query_and_replaces_key() {
        let u = endpoint(
            "/search/tracks?client_id=old&offset=2",
            &json!({"q":"а & б","limit":30}),
            "new",
        )
        .unwrap();
        assert_eq!(u.host_str(), Some("api-v2.soundcloud.com"));
        assert_eq!(u.query().unwrap().matches("client_id=").count(), 1);
        assert!(u.query_pairs().any(|(k, v)| k == "q" && v == "а & б"));
        assert!(u.query_pairs().any(|(k, v)| k == "client_id" && v == "new"));
    }
}
