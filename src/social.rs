//! Social client. Account credentials stay inside this process. A change of
//! identity invalidates pending responses, as well as the old event stream.
use super::*;
use reqwest::{Client, Method, StatusCode, Url};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::{
    task::JoinHandle,
    time::{sleep, timeout},
};

const DEFAULT: &str = "http://127.0.0.1:8787";
const TIMEOUT: Duration = Duration::from_secs(12);
const MAX_FRAME: usize = 16 * 1024 * 1024;
type Answer = std::result::Result<V, String>;

pub struct Controller {
    rt: tokio::runtime::Runtime,
    api: Api,
}
#[derive(Clone)]
struct Api {
    session: Arc<Mutex<Session>>,
    client: Arc<OnceLock<Client>>,
}
struct Session {
    path: PathBuf,
    url: String,
    token: String,
    user: V,
    generation: u64,
    status: &'static str,
    stream: Option<JoinHandle<()>>,
}
#[derive(Clone)]
struct Identity {
    url: String,
    token: String,
    generation: u64,
}
fn normalize(input: &str) -> std::result::Result<String, String> {
    let input = input.trim().trim_end_matches('/');
    if input.is_empty() {
        return Err("Укажи адрес сервера".into());
    }
    let raw = if input.contains("://") {
        input.to_string()
    } else {
        format!("http://{input}")
    };
    let mut url = Url::parse(&raw).map_err(|_| "Неверный адрес сервера")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Неверный адрес сервера".into());
    }
    let authority = raw
        .split_once("://")
        .unwrap()
        .1
        .split('/')
        .next()
        .unwrap_or("");
    let port = authority
        .rsplit_once(':')
        .and_then(|(_, p)| p.parse::<u16>().ok());
    if url.scheme() == "http" && port.is_none() {
        url.set_port(Some(8787)).map_err(|_| "Неверный порт")?;
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}
fn send(name: &str, data: &V) {
    let _ = reply(&json!({"notify":"social","data":{"ev":name,"data":data}}));
}
impl Controller {
    pub fn open(dir: &Path) -> Result<Self> {
        let path = dir.join("account.json");
        let mut stored = read(&path).unwrap_or_default();
        let base = read(&dir.join("settings.json")).unwrap_or_default();
        let url = normalize(s(&base["accServer"])).unwrap_or_else(|_| DEFAULT.into());
        let compatible = stored["server"].is_null() || stored["server"] == url;
        let token = if compatible {
            s(&stored["token"]).to_owned()
        } else {
            String::new()
        };
        let user = if token.is_empty() {
            V::Null
        } else {
            stored["user"].take()
        };
        let session = Session {
            path,
            url,
            token,
            user,
            generation: 0,
            status: "off",
            stream: None,
        };
        let api = Api {
            session: Arc::new(Mutex::new(session)),
            client: Arc::new(OnceLock::new()),
        };
        Ok(Self {
            api,
            rt: tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()?,
        })
    }
    pub fn dispatch(&self, id: V, op: &str, data: V) {
        let api = self.api.clone();
        let op = op.to_owned();
        self.rt.spawn(async move {
            let result = api.command(&op, data).await.map_err(Into::into);
            let _ = reply(&response(id, result));
        });
    }
}
impl Session {
    fn identity(&self) -> Identity {
        Identity {
            url: self.url.clone(),
            token: self.token.clone(),
            generation: self.generation,
        }
    }
    fn persist(&self) -> std::result::Result<(), String> {
        save(
            &self.path,
            &json!({"token":self.token,"user":self.user,"server":self.url}),
        )
        .map_err(|e| e.to_string())
    }
    fn info(&self) -> V {
        json!({"user":self.user,"server":self.url,"loggedIn":!self.token.is_empty(),"conn":self.status})
    }
    fn status(&mut self, state: &'static str) {
        if self.status != state {
            self.status = state;
            send("_conn", &json!({"state":state}));
        }
    }
    fn stop(&mut self) {
        if let Some(task) = self.stream.take() {
            task.abort()
        }
        self.generation = self.generation.wrapping_add(1);
        self.status("off");
    }
    fn clear(&mut self) -> std::result::Result<(), String> {
        self.stop();
        self.user = V::Null;
        self.token.clear();
        self.persist()
    }
    fn start(&mut self, api: Api) {
        self.stop();
        if self.token.is_empty() {
            return;
        }
        let identity = self.identity();
        self.status("connecting");
        self.stream = Some(tokio::spawn(api.listen(identity)));
    }
}
impl Api {
    fn client(&self) -> std::result::Result<&Client, String> {
        if let Some(client) = self.client.get() {
            return Ok(client);
        }
        let client = Client::builder()
            .connect_timeout(TIMEOUT)
            .tcp_keepalive(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "Не удалось настроить сеть")?;
        Ok(self.client.get_or_init(|| client))
    }
    fn current(
        &self,
        id: &Identity,
    ) -> std::result::Result<std::sync::MutexGuard<'_, Session>, String> {
        let guard = self.session.lock().unwrap();
        if guard.generation != id.generation {
            return Err("Сессия изменилась".into());
        }
        Ok(guard)
    }
    fn expire(&self, id: &Identity) {
        if let Ok(mut session) = self.current(id) {
            let _ = session.clear();
            send("logout", &json!({"reason":"Сессия истекла — войди снова"}));
        }
    }
    async fn request(
        &self,
        id: &Identity,
        method: Method,
        path: &str,
        body: &V,
        authenticated: bool,
    ) -> Answer {
        if !path.starts_with('/')
            || path.starts_with("//")
            || !path
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_-/.?=&%@".contains(&c))
        {
            return Err("Неверный запрос".into());
        }
        let mut req = self
            .client()?
            .request(method, format!("{}{path}", id.url))
            .timeout(TIMEOUT)
            .header("Accept", "application/json");
        if authenticated {
            if id.token.is_empty() {
                return Err("Сначала войди в аккаунт".into());
            }
            req = req.bearer_auth(&id.token);
        }
        if !body.is_null() {
            req = req.json(body)
        }
        let response = req.send().await.map_err(|e| {
            if e.is_timeout() {
                "Сервер не отвечает".to_string()
            } else {
                format!(
                    "Нет связи с сервером {}",
                    id.url
                        .split_once("://")
                        .map_or(id.url.as_str(), |(_, host)| host)
                )
            }
        })?;
        if authenticated && response.status() == StatusCode::UNAUTHORIZED {
            self.expire(id)
        }
        let mut result: V = response
            .json()
            .await
            .map_err(|_| "Сервер ответил непонятно — это точно сервер Sonora?")?;
        if result["ok"] != true {
            return Err(result["error"].as_str().unwrap_or("Ошибка сервера").into());
        }
        Ok(result["data"].take())
    }
    async fn command(&self, op: &str, mut data: V) -> Answer {
        let mut id = self.session.lock().unwrap().identity();
        match op {
            "accInfo" => Ok(self.current(&id)?.info()),
            "accStart" => {
                let mut session = self.current(&id)?;
                session.start(self.clone());
                Ok(session.info())
            }
            "accStop" => {
                self.current(&id)?.stop();
                Ok(json!(true))
            }
            "accPing" => {
                if !s(&data).trim().is_empty() {
                    id.url = normalize(s(&data))?
                }
                let mut result = self
                    .request(&id, Method::GET, "/ping", &V::Null, false)
                    .await?;
                if result["name"] != "sonora-server" {
                    return Err("По этому адресу не сервер Sonora".into());
                }
                result["url"] = json!(id.url);
                Ok(result)
            }
            "accSetServer" => {
                let url = normalize(s(&data))?;
                let mut session = self.current(&id)?;
                if session.url != url {
                    session.url = url;
                    session.clear()?;
                }
                Ok(session.info())
            }
            "accAuth" => {
                let path = if data["mode"] == "register" {
                    "/auth/register"
                } else {
                    "/auth/login"
                };
                let body =
                    json!({"name":data["name"],"login":data["login"],"password":data["password"]});
                let mut result = self.request(&id, Method::POST, path, &body, false).await?;
                let token = s(&result["token"]);
                if token.is_empty() || !result["user"].is_object() {
                    return Err("Неверный ответ сервера".into());
                }
                let mut session = self.current(&id)?;
                session.token = token.into();
                session.user = result["user"].take();
                session.persist()?;
                session.start(self.clone());
                Ok(session.user.clone())
            }
            "accLogout" => {
                self.current(&id)?.clear()?;
                if !id.token.is_empty() {
                    let _ = self
                        .request(&id, Method::POST, "/auth/logout", &json!({}), true)
                        .await;
                }
                Ok(json!(true))
            }
            "net" => {
                let method = match data["m"]
                    .as_str()
                    .unwrap_or("GET")
                    .to_ascii_uppercase()
                    .as_str()
                {
                    "GET" => Method::GET,
                    "POST" => Method::POST,
                    "PATCH" => Method::PATCH,
                    _ => return Err("Неверный запрос".into()),
                };
                let body = data["b"].take();
                let path = s(&data["p"]);
                let result = self.request(&id, method, path, &body, true).await?;
                let mut session = self.current(&id)?;
                if path == "/me" && !result["id"].is_null() {
                    session.user = result.clone();
                    session.persist()?;
                }
                Ok(result)
            }
            _ => Err("Неизвестная команда".into()),
        }
    }
    async fn listen(self, id: Identity) {
        let mut delay = 1500;
        loop {
            let Ok(client) = self.client() else { return };
            let req = client
                .get(format!("{}/events", id.url))
                .bearer_auth(&id.token)
                .header("Accept", "text/event-stream");
            if let Ok(Ok(mut response)) = timeout(TIMEOUT, req.send()).await {
                if response.status() == StatusCode::UNAUTHORIZED {
                    self.expire(&id);
                    return;
                }
                if response.status() == StatusCode::OK {
                    if let Ok(mut session) = self.current(&id) {
                        session.status("on")
                    } else {
                        return;
                    }
                    delay = 1500;
                    let mut reader = Frames::default();
                    while let Ok(Ok(Some(chunk))) =
                        timeout(Duration::from_secs(50), response.chunk()).await
                    {
                        let Ok(events) = reader.feed(&chunk) else {
                            break;
                        };
                        for (name, data) in events {
                            let Ok(mut session) = self.current(&id) else {
                                return;
                            };
                            if name == "hello" && data["me"].is_object() {
                                session.user = data["me"].clone();
                                let _ = session.persist();
                            }
                            send(&name, &data);
                        }
                    }
                }
            }
            if let Ok(mut session) = self.current(&id) {
                session.status("connecting")
            } else {
                return;
            }
            sleep(Duration::from_millis(delay)).await;
            delay = (delay * 8 / 5).min(15000);
        }
    }
}

#[derive(Default)]
struct Frames {
    line: Vec<u8>,
    event: String,
    body: Vec<u8>,
}
impl Frames {
    fn feed(&mut self, chunk: &[u8]) -> std::result::Result<Vec<(String, V)>, ()> {
        let mut events = vec![];
        for part in chunk.split_inclusive(|&byte| byte == b'\n') {
            if self.line.len() + part.len() + self.body.len() > MAX_FRAME {
                return Err(());
            }
            self.line.extend_from_slice(part);
            if !self.line.ends_with(b"\n") {
                continue;
            }
            self.line.pop();
            if self.line.ends_with(b"\r") {
                self.line.pop();
            }
            if self.line.is_empty() {
                let name = std::mem::take(&mut self.event);
                if let Ok(data) = serde_json::from_slice(&self.body) {
                    events.push((
                        if name.is_empty() {
                            "message".into()
                        } else {
                            name
                        },
                        data,
                    ));
                }
                self.body.clear();
            } else if let Some(value) = self.line.strip_prefix(b"event:") {
                self.event = String::from_utf8_lossy(value).trim().into();
            } else if let Some(value) = self.line.strip_prefix(b"data:") {
                if !self.body.is_empty() {
                    self.body.push(b'\n')
                }
                self.body.extend_from_slice(value);
            }
            self.line.clear();
        }
        Ok(events)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn addresses() {
        assert_eq!(normalize("localhost").unwrap(), "http://localhost:8787");
        assert_eq!(
            normalize("http://[::1]:8000///").unwrap(),
            "http://[::1]:8000"
        );
        assert_eq!(
            normalize("https://example.test/").unwrap(),
            "https://example.test"
        );
        for bad in [
            "",
            "ftp://example.test",
            "http://u:p@example.test",
            "http://example.test/?q=1",
        ] {
            assert!(normalize(bad).is_err());
        }
    }
    #[test]
    fn arbitrary_chunk_boundaries() {
        let text="retry: 3000\r\nevent: hello\r\ndata: {\"msg\":\"привет\"}\r\n\r\n: ping\n\nevent: a\ndata: [1,\ndata: 2]\n\n";
        for n in 1..16 {
            let mut reader = Frames::default();
            let frames = text
                .as_bytes()
                .chunks(n)
                .flat_map(|chunk| reader.feed(chunk).unwrap())
                .collect::<Vec<_>>();
            assert_eq!(
                frames,
                vec![
                    ("hello".into(), json!({"msg":"привет"})),
                    ("a".into(), json!([1, 2]))
                ]
            );
        }
    }
}
