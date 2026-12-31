//! Axum transport for the headless server and Electron's private child.
//! No request can set the derived password, session key or connection ID.
use super::*;
use axum::{
    body::to_bytes,
    extract::{ConnectInfo, Request, State},
    http::{Method, StatusCode},
    response::{
        sse::{Event, KeepAlive},
        IntoResponse, Response, Sse,
    },
    Json, Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use futures_core::Stream;
use std::{
    convert::Infallible,
    net::SocketAddr,
    pin::Pin,
    sync::{Arc, Mutex, MutexGuard},
    task::{Context, Poll},
    time::Duration,
};
use tokio::{
    sync::{mpsc, OwnedSemaphorePermit, Semaphore},
    task::spawn_blocking,
};

const BODY_LIMIT: usize = 4 * 1024 * 1024;
const EVENT_LIMIT: usize = 16 * 1024 * 1024;
const GRACE: Duration = Duration::from_secs(20);

#[derive(Clone)]
struct App {
    hub: Arc<Mutex<Hub>>,
    hash_slots: Arc<Semaphore>,
    trust_proxy: bool,
}
struct Hub {
    server: Server,
    clients: HashMap<String, HashMap<String, Client>>,
    expiring: HashMap<String, String>,
}
struct Client {
    tx: mpsc::Sender<Frame>,
    budget: Arc<Semaphore>,
    token: String,
}
struct Frame {
    event: Arc<(String, String)>,
    _permit: OwnedSemaphorePermit,
}
struct Events {
    uid: String,
    connection: String,
    app: App,
    rx: mpsc::Receiver<Frame>,
}
impl Stream for Events {
    type Item = std::result::Result<Event, Infallible>;
    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        if self.rx.is_closed() {
            return Poll::Ready(None);
        }
        self.rx.poll_recv(cx).map(|frame| {
            frame.map(|frame| {
                let (name, data) = frame.event.as_ref();
                let event = Event::default().event(name).data(data);
                Ok(if name == "hello" {
                    event.retry(Duration::from_secs(3))
                } else {
                    event
                })
            })
        })
    }
}
impl Drop for Events {
    fn drop(&mut self) {
        let app = self.app.clone();
        let uid = self.uid.clone();
        let connection = self.connection.clone();
        if let Ok(rt) = tokio::runtime::Handle::try_current() {
            rt.spawn(async move {
                let target = app.clone();
                let user = uid.clone();
                let cid = connection.clone();
                let disconnected = spawn_blocking(move || {
                    let Ok(mut hub) = target.lock() else {
                        return false;
                    };
                    hub.disconnect(&user, &cid)
                })
                .await;
                if !matches!(disconnected, Ok(true)) {
                    return;
                }
                tokio::time::sleep(GRACE).await;
                let _ = spawn_blocking(move || {
                    let Ok(mut hub) = app.lock() else { return };
                    if hub.expiring.get(&uid) == Some(&connection) {
                        hub.expiring.remove(&uid);
                        let _ = hub.run("expire", json!({"uid":uid}));
                    }
                })
                .await;
            });
        }
    }
}

fn frame(name: &str, mut data: V) -> Arc<(String, String)> {
    data["now"] = json!(now());
    Arc::new((name.to_owned(), data.to_string()))
}
impl Client {
    fn enqueue(&self, event: &Arc<(String, String)>) -> bool {
        let Ok(permit) = self
            .budget
            .clone()
            .try_acquire_many_owned(event.1.len() as u32)
        else {
            return false;
        };
        self.tx
            .try_send(Frame {
                event: event.clone(),
                _permit: permit,
            })
            .is_ok()
    }
}
impl Hub {
    fn run(&mut self, op: &str, request: V) -> Result<V> {
        let result = self.server.handle(op, request);
        for mut packet in std::mem::take(&mut self.server.events) {
            let Some(group) = self.clients.get_mut(s(&packet[0])) else {
                continue;
            };
            let body = packet[2].take();
            let message = frame(s(&packet[1]), body);
            group.retain(|_, client| client.enqueue(&message));
        }
        result
    }
    fn disconnect(&mut self, uid: &str, connection: &str) -> bool {
        if let Some(group) = self.clients.get_mut(uid) {
            group.remove(connection);
            if group.is_empty() {
                self.clients.remove(uid);
            }
        }
        let last = self.run("disconnect", json!({"uid":uid,"connection":connection}));
        if matches!(last, Ok(V::Bool(true))) {
            self.expiring.insert(uid.into(), connection.into());
            return true;
        }
        false
    }
    fn subscribe(
        &mut self,
        app: &App,
        token: String,
        connection: String,
        hello: V,
    ) -> Result<Response> {
        let uid = s(&hello["me"]["id"]).to_owned();
        let (tx, rx) = mpsc::channel(64);
        let client = Client {
            tx,
            token,
            budget: Arc::new(Semaphore::new(EVENT_LIMIT)),
        };
        if !client.enqueue(&frame("hello", hello)) {
            self.disconnect(&uid, &connection);
            return Err("500:Слишком большой профиль".into());
        }
        self.expiring.remove(&uid);
        self.clients
            .entry(uid.clone())
            .or_default()
            .insert(connection.clone(), client);
        let stream = Events {
            app: app.clone(),
            uid,
            connection,
            rx,
        };
        let response = Sse::new(stream).keep_alive(KeepAlive::new().interval(GRACE).text("ping"));
        Ok((
            [("X-Accel-Buffering", "no"), ("Connection", "keep-alive")],
            response,
        )
            .into_response())
    }
}
fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| "500:Ошибка генератора случайных чисел")?;
    Ok(bytes)
}
fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut text = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        let _ = write!(text, "{b:02x}");
    }
    text
}
fn password_hash(password: &str, salt: &str) -> Result<String> {
    // Existing db.json stores a hex string as the UTF-8 salt for Node scrypt.
    let params = scrypt::Params::new(14, 8, 1, 64).map_err(|_| "500:Ошибка параметров scrypt")?;
    let mut bytes = [0u8; 64];
    scrypt::scrypt(password.as_bytes(), salt.as_bytes(), &params, &mut bytes)
        .map_err(|_| "500:Ошибка scrypt")?;
    Ok(hex(&bytes))
}
impl App {
    fn lock(&self) -> Result<MutexGuard<'_, Hub>> {
        self.hub
            .lock()
            .map_err(|_| "500:Ошибка состояния сервера".into())
    }
    fn credentials(&self, req: &mut V) -> Result<()> {
        let password = req["body"]["password"].take();
        let old = req["body"]["old"].take();
        let prepare = json!({"ip":req["ip"],"path":req["path"],"token":req["token"],"body":{"login":req["body"]["login"]}});
        let existing = self.lock()?.run("prepare", prepare)?;
        let login = req["path"] == "/auth/login";
        if !login {
            match s(&password).encode_utf16().count() {
                0..=5 => return Err("Пароль — минимум 6 символов".into()),
                129.. => return Err("Слишком длинный пароль".into()),
                _ => {}
            }
        }
        if req["path"] == "/me/password" {
            req["old"] = json!(password_hash(s(&old), s(&existing))?);
        }
        let salt = if login {
            s(&existing).to_owned()
        } else {
            hex(&random::<16>()?)
        };
        req["hash"] = json!(password_hash(s(&password), &salt)?);
        req["salt"] = json!(salt);
        req["key"] = json!(URL_SAFE_NO_PAD.encode(random::<32>()?));
        req["color"] = json!(random::<1>()?[0] % 9);
        Ok(())
    }
    fn dispatch(&self, mut req: V) -> Result<Response> {
        let post = req["method"] == "POST";
        let auth = post
            && matches!(
                s(&req["path"]),
                "/auth/login" | "/auth/register" | "/me/password"
            );
        if auth {
            self.credentials(&mut req)?
        }
        let subscribe = req["method"] == "GET" && req["path"] == "/events";
        let revoke = post && matches!(s(&req["path"]), "/auth/logout" | "/me/password");
        if req["path"] == "/rooms" {
            const SYMBOLS: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
            req["code"] = json!(random::<6>()?
                .map(|n| char::from(SYMBOLS[(n % 32) as usize]))
                .iter()
                .collect::<String>());
        }
        req["uid"] = json!(URL_SAFE_NO_PAD.encode(random::<9>()?));
        let connection = if subscribe {
            URL_SAFE_NO_PAD.encode(random::<9>()?)
        } else {
            String::new()
        };
        req["connection"] = json!(connection);
        let token = s(&req["token"]).to_owned();
        let mut hub = self.lock()?;
        let result = hub.run("request", req)?;
        if subscribe {
            return hub.subscribe(self, token, connection, result);
        }
        if revoke {
            let Hub {
                clients, server, ..
            } = &mut *hub;
            for group in clients.values_mut() {
                group.retain(|_, client| server.db["sessions"][&client.token].is_object());
            }
        }
        drop(hub);
        let mut payload = json!({"ok":true,"now":now()});
        payload["data"] = result;
        Ok(Json(payload).into_response())
    }
}

fn error(message: &str) -> Response {
    let (status, detail) = message
        .split_once(':')
        .and_then(|(code, detail)| {
            let n = code.parse::<u16>().ok()?;
            if !(400..=599).contains(&n) {
                return None;
            }
            Some((StatusCode::from_u16(n).ok()?, detail))
        })
        .unwrap_or((StatusCode::BAD_REQUEST, message));
    (status, Json(json!({"ok":false,"now":now(),"error":detail}))).into_response()
}

async fn process(app: App, addr: SocketAddr, request: Request) -> Response {
    if request.method() == Method::OPTIONS {
        return (
            StatusCode::NO_CONTENT,
            [
                (
                    "Access-Control-Allow-Headers",
                    "Authorization, Content-Type",
                ),
                ("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS"),
            ],
        )
            .into_response();
    }
    let (parts, body) = request.into_parts();
    let mut token = None;
    let mut q = None;
    for (key, value) in form_urlencoded::parse(parts.uri.query().unwrap_or("").as_bytes()) {
        match key.as_ref() {
            "token" if token.is_none() => token = Some(value.into_owned()),
            "q" if q.is_none() => q = Some(value.into_owned()),
            _ => {}
        }
    }
    let header = |key: &str| parts.headers.get(key)?.to_str().ok();
    let token = header("authorization")
        .and_then(|v| v.strip_prefix("Bearer "))
        .or(token.as_deref())
        .unwrap_or_default();
    let ip = if app.trust_proxy {
        header("x-forwarded-for")
            .and_then(|v| v.split(',').next())
            .and_then(|v| v.trim().parse().ok())
            .unwrap_or(addr.ip())
    } else {
        addr.ip()
    };
    let path = parts.uri.path();
    let mut message =
        json!({"method":parts.method.as_str(),"ip":ip.to_string(),"token":token,"path":path,"q":q});
    message["body"] = if parts.method == Method::GET {
        json!({})
    } else {
        let Ok(bytes) = to_bytes(body, BODY_LIMIT).await else {
            return error("413:Слишком большой запрос");
        };
        if bytes.is_empty() {
            json!({})
        } else {
            match serde_json::from_slice::<V>(&bytes) {
                Ok(obj @ V::Object(_)) => obj,
                _ => return error("Неверный JSON"),
            }
        }
    };
    let slot = if parts.method == Method::POST
        && matches!(path, "/auth/login" | "/auth/register" | "/me/password")
    {
        match app.hash_slots.clone().try_acquire_owned() {
            Ok(slot) => Some(slot),
            Err(_) => return error("429:Слишком много попыток, подожди минуту"),
        }
    } else {
        None
    };
    spawn_blocking(move || {
        let _slot = slot;
        app.dispatch(message)
            .unwrap_or_else(|e| error(&e.to_string()))
    })
    .await
    .unwrap_or_else(|_| error("500:Внутренняя ошибка сервера"))
}

async fn handler(
    State(app): State<App>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    let mut response = process(app, addr, request).await;
    response
        .headers_mut()
        .insert("access-control-allow-origin", "*".parse().unwrap());
    response
        .headers_mut()
        .insert("cache-control", "no-store".parse().unwrap());
    response
}

pub fn serve(dir: &Path, host: &str, port: u16, embedded: bool) -> Result<()> {
    let app = App {
        hub: Arc::new(Mutex::new(Hub {
            server: Server::open(dir)?,
            clients: HashMap::new(),
            expiring: HashMap::new(),
        })),
        hash_slots: Arc::new(Semaphore::new(4)),
        trust_proxy: env::var("TRUST_PROXY").as_deref() == Ok("1"),
    };
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .max_blocking_threads(8)
        .enable_all()
        .build()?;
    rt.block_on(async move {
        let socket = match tokio::net::TcpListener::bind((host, port)).await {
            Ok(socket) => socket,
            Err(e) if e.kind() == io::ErrorKind::AddrInUse => return Err("EADDRINUSE".into()),
            Err(e) => return Err(e.into()),
        };
        let router = Router::new().fallback(handler).with_state(app);
        let port = socket.local_addr()?.port();
        reply(&json!({"ready":true,"host":host,"port":port}))?;
        let serve = async move {
            axum::serve(
                socket,
                router.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
        };
        if embedded {
            // The server should never survive an unexpected Electron exit.
            let (tx, rx) = tokio::sync::oneshot::channel();
            std::thread::spawn(move || {
                let _ = io::stdin().read_line(&mut String::new());
                let _ = tx.send(());
            });
            let job = tokio::spawn(serve);
            let _ = rx.await;
            job.abort();
        } else {
            serve.await?
        }
        Ok(())
    })
}
