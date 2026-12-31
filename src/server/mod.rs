//! State machine for the standalone and embedded servers. Only the trusted
//! transport supplies random bytes, password derivations and connection IDs.
use super::*;
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use subtle::ConstantTimeEq;
pub mod http;
mod rooms;

pub struct Server {
    path: PathBuf,
    db: V,
    rooms: V,
    membership: HashMap<String, String>,
    status: V,
    connections: HashMap<String, HashSet<String>>,
    limits: HashMap<String, VecDeque<u64>>,
    pub events: Vec<V>,
}
fn text(v: &V, max: usize) -> String {
    let t = if v.is_number() {
        v.to_string()
    } else {
        s(v).to_string()
    };
    t.trim().chars().take(max).collect()
}
fn has(v: &V, k: &str) -> bool {
    list(v).iter().any(|e| e == k)
}
fn remove(v: &mut V, k: &str) {
    if let Some(a) = v.as_array_mut() {
        a.retain(|e| e != k)
    }
}
fn add(v: &mut V, k: &str) {
    if !has(v, k) {
        if let Some(a) = v.as_array_mut() {
            a.push(json!(k))
        }
    }
}
fn track(t: &V) -> Option<V> {
    let mut out = json!({});
    for k in [
        "id",
        "title",
        "artist",
        "artwork",
        "url",
        "artistUrl",
        "source",
        "vkId",
        "genre",
        "album",
        "waveform",
    ] {
        if !t[k].is_null() {
            out[k] = json!(text(&t[k], 600))
        }
    }
    for k in ["duration", "plays", "likes"] {
        if t[k].is_number() {
            out[k] = t[k].clone()
        } else if let Ok(n) = s(&t[k]).parse::<f64>() {
            if n.is_finite() {
                out[k] = json!(n)
            }
        }
    }
    for k in ["snippet", "downloadable", "streamable"] {
        if let Some(b) = t[k].as_bool() {
            out[k] = json!(b)
        }
    }
    (!s(&out["id"]).is_empty()).then_some(out)
}
fn image(v: &V, max: usize) -> Result<V> {
    if v.is_null() || v == "" {
        return Ok(json!(""));
    }
    if s(v).len() > max * 137 / 100 {
        return Err("Файл слишком большой".into());
    }
    if let Some((kind, body)) = s(v).split_once(";base64,") {
        if matches!(
            kind,
            "data:image/png"
                | "data:image/jpeg"
                | "data:image/jpg"
                | "data:image/webp"
                | "data:image/gif"
        ) && !body.is_empty()
            && body
                .bytes()
                .all(|x| x.is_ascii_alphanumeric() || b"+/=".contains(&x))
        {
            return Ok(v.clone());
        }
    }
    Err("Нужен файл PNG, JPG, WEBP или GIF".into())
}
impl Server {
    pub fn open(dir: &Path) -> Result<Self> {
        let path = dir.join("db.json");
        let db = if path.try_exists()? {
            read(&path)?
        } else {
            json!({"users":{},"sessions":{}})
        };
        if !db["users"].is_object() || !db["sessions"].is_object() {
            return Err("Повреждена база Sonora".into());
        }
        Ok(Self {
            path,
            db,
            rooms: json!({}),
            status: json!({}),
            connections: HashMap::new(),
            membership: HashMap::new(),
            limits: HashMap::new(),
            events: vec![],
        })
    }
    fn persist(&mut self) -> Result<()> {
        if let Err(e) = save(&self.path, &self.db) {
            self.events.clear();
            // Keep a failed write from becoming visible in later requests.
            self.db = if self.path.exists() {
                read(&self.path)?
            } else {
                json!({"users":{},"sessions":{}})
            };
            eprintln!("database: {e}");
            return Err("500:Ошибка сохранения базы".into());
        }
        Ok(())
    }
    fn rate(&mut self, key: String, n: usize, ms: u64) -> Result<()> {
        let time = now();
        if self.limits.len() > 1024 {
            self.limits
                .retain(|_, q| q.back().is_some_and(|&t| time.saturating_sub(t) < 3600000))
        }
        let q = self.limits.entry(key).or_default();
        while q.front().is_some_and(|&t| time.saturating_sub(t) >= ms) {
            q.pop_front();
        }
        if q.len() >= n {
            return Err("429:Слишком много попыток, подожди минуту".into());
        }
        q.push_back(time);
        Ok(())
    }
    fn lookup(&self, login: &str) -> Option<String> {
        let key = login.to_lowercase();
        self.db["users"]
            .as_object()?
            .iter()
            .find(|(_, u)| u["login"] == key)
            .map(|(k, _)| k.clone())
    }
    fn target(&self, b: &V) -> Result<String> {
        let id = s(&b["id"]);
        if self.db["users"][id].is_object() {
            return Ok(id.into());
        }
        self.lookup(s(&b["login"]))
            .ok_or_else(|| "404:Пользователь не найден".into())
    }
    fn auth(&self, token: &str) -> Result<String> {
        let id = s(&self.db["sessions"][token]["uid"]);
        if self.db["users"][id].is_object() {
            Ok(id.into())
        } else {
            Err("401:Нужно войти заново".into())
        }
    }
    fn push(&mut self, id: &str, event: &str, data: V) {
        if self.connections.contains_key(id) {
            self.events.push(json!([id, event, data]))
        }
    }
    fn presence(&mut self, id: &str, refresh: bool) {
        for f in list(&self.db["users"][id]["friends"]).to_vec() {
            let user = if refresh {
                V::Null
            } else {
                self.light(id, s(&f))
            };
            self.push(s(&f), "presence", json!({"id":id,"user":user}));
        }
    }
    fn relation(&self, me: &str, id: &str) -> &'static str {
        if me == id {
            return "self";
        }
        for (field, rel) in [
            ("friends", "friend"),
            ("inReq", "incoming"),
            ("outReq", "outgoing"),
        ] {
            if has(&self.db["users"][me][field], id) {
                return rel;
            }
        }
        "none"
    }
    fn light(&self, id: &str, me: &str) -> V {
        let u = &self.db["users"][id];
        if !u.is_object() {
            return V::Null;
        }
        let online = self.connections.contains_key(id);
        let friend = id == me || has(&u["friends"], me);
        let room = self.membership.get(id).filter(|_| friend).map(|rid| {
            let r = &self.rooms[rid];
            json!({"id":rid,"name":r["name"],"count":list(&r["members"]).len()})
        });
        let status = if friend && online {
            &self.status[id]
        } else {
            &V::Null
        };
        json!({"id":id,"login":u["login"],"name":u["name"],"avatar":s(&u["avatar"]),"color":s(&u["color"]),
        "online":online,"lastSeen":num(&u["lastSeen"]),"status":status,"room":room})
    }
    fn people(&self, ids: &V, me: &str, limit: usize) -> Vec<V> {
        list(ids)
            .iter()
            .take(limit)
            .map(|id| self.light(s(id), me))
            .filter(V::is_object)
            .collect()
    }
    fn full(&self, id: &str, me: &str) -> V {
        let u = &self.db["users"][id];
        let mut v = self.light(id, me);
        for k in ["bio", "banner", "created", "showcase"] {
            v[k] = u[k].clone()
        }
        v["friendsCount"] = json!(list(&u["friends"]).len());
        v["relation"] = json!(self.relation(me, id));
        v["friends"] = V::Array(self.people(&u["friends"], me, 24));
        v["mutual"] = json!(list(&u["friends"])
            .iter()
            .filter(|x| id != me && has(&self.db["users"][me]["friends"], s(x)))
            .count());
        if id == me {
            v["incoming"] = json!(list(&u["inReq"]).len())
        }
        v
    }
    pub fn handle(&mut self, op: &str, a: V) -> Result<V> {
        let token = s(&a["token"]);
        let b = &a["body"];
        let ip = s(&a["ip"]);
        let path = s(&a["path"]);
        let m = s(&a["method"]);
        let login = text(&b["login"], 64).to_lowercase();
        let no_login = "401:Неверный логин или пароль";
        match op {
            "disconnect" => {
                let id = s(&a["uid"]);
                if let Some(set) = self.connections.get_mut(id) {
                    set.remove(s(&a["connection"]));
                    if set.is_empty() {
                        self.connections.remove(id);
                        self.db["users"][id]["lastSeen"] = json!(now());
                        self.persist()?;
                        return Ok(json!(true));
                    }
                }
                return Ok(json!(false));
            }
            "expire" => {
                let id = s(&a["uid"]);
                if !self.connections.contains_key(id) {
                    self.status.as_object_mut().unwrap().remove(id);
                    self.leave(id, false);
                    self.presence(id, false)
                }
                return Ok(V::Null);
            }
            "prepare" => match path {
                "/auth/register" => {
                    self.rate(format!("reg:{ip}"), 8, 3600000)?;
                    return Ok(V::Null);
                }
                "/auth/login" => {
                    self.rate(format!("login:{ip}"), 12, 60000)?;
                    let id = self.lookup(&login).ok_or(no_login)?;
                    return Ok(self.db["users"][id]["salt"].clone());
                }
                "/me/password" => {
                    let id = self.auth(token)?;
                    self.rate(format!("pass:{id}"), 12, 60000)?;
                    return Ok(self.db["users"][id]["salt"].clone());
                }
                _ => return Err("404:Не найдено".into()),
            },
            _ => {}
        }
        let users = &self.db["users"];
        if (m, path) == ("GET", "/ping") {
            return Ok(
                json!({"name":"sonora-server","version":env!("CARGO_PKG_VERSION"),"users":users.as_object().unwrap().len()}),
            );
        }
        if m == "POST" && matches!(path, "/auth/login" | "/auth/register") {
            let id = if path.ends_with("register") {
                if !(3..=24).contains(&login.len())
                    || !login
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"_.".contains(&c))
                {
                    return Err("Логин: 3–24 символа, латиница, цифры, _ и .".into());
                }
                if self.lookup(&login).is_some() {
                    return Err("Этот логин уже занят".into());
                }
                let mut name = text(&b["name"], 40);
                if name.is_empty() {
                    name = text(&b["login"], 40)
                }
                let id = s(&a["uid"]);
                let colors = [
                    "#ff4e80", "#f76b15", "#f5a524", "#30a46c", "#12a594", "#3e9bff", "#6e56cf",
                    "#d6409f", "#e0705a",
                ];
                self.db["users"][id] = json!({"id":id,"login":login,"name":name,"bio":"","avatar":"","banner":"","color":colors[num(&a["color"]) as usize%9],"salt":a["salt"],"hash":a["hash"],"created":now(),"lastSeen":now(),"friends":[],"inReq":[],"outReq":[],"showcase":[]});
                id.to_owned()
            } else {
                let id = self.lookup(&login).ok_or(no_login)?;
                if !bool::from(
                    s(&users[&id]["hash"])
                        .as_bytes()
                        .ct_eq(s(&a["hash"]).as_bytes()),
                ) {
                    return Err(no_login.into());
                }
                id
            };
            let key = s(&a["key"]);
            self.db["sessions"][key] = json!({"uid":id,"at":now()});
            self.persist()?;
            return Ok(json!({"token":key,"user":self.full(&id,&id)}));
        }
        let uid = self.auth(token)?;
        let me = uid.as_str();
        self.db["users"][me]["lastSeen"] = json!(now());
        let u = &self.db["users"][me];
        let parts = path.split('/').skip(1).collect::<Vec<_>>();
        match (m, parts.as_slice()) {
            ("GET", ["events"]) => {
                let set = self.connections.entry(uid.clone()).or_default();
                let first = set.is_empty();
                set.insert(s(&a["connection"]).into());
                if first {
                    self.presence(me, false)
                }
                Ok(json!({"me":self.full(me,me)}))
            }
            ("POST", ["auth", "logout"]) => {
                self.db["sessions"].as_object_mut().unwrap().remove(token);
                self.persist()?;
                self.leave(me, false);
                Ok(json!(true))
            }
            ("GET", ["me"]) => Ok(self.full(me, me)),
            ("PATCH", ["me"]) => {
                let mut next = u.clone();
                for (k, v) in b.as_object().ok_or("Неверный профиль")? {
                    next[k] = match k.as_str() {
                        "name" => {
                            let name = text(v, 40);
                            if name.is_empty() {
                                return Err("Имя не может быть пустым".into());
                            }
                            json!(name)
                        }
                        "bio" => json!(text(v, 300)),
                        "avatar" => image(v, 600 * 1024)?,
                        "banner" => image(v, 2621440)?,
                        "color"
                            if s(v).len() == 7
                                && s(v).starts_with('#')
                                && s(v)[1..].bytes().all(|c| c.is_ascii_hexdigit()) =>
                        {
                            v.clone()
                        }
                        "showcase" => V::Array(list(v).iter().filter_map(track).take(8).collect()),
                        _ => continue,
                    };
                }
                self.db["users"][me] = next;
                self.persist()?;
                self.presence(me, true);
                if let Some(rid) = self.membership.get(me).cloned() {
                    self.changed(&rid)
                }
                Ok(self.full(me, me))
            }
            ("POST", ["me", "password"]) => {
                if !bool::from(s(&u["hash"]).as_bytes().ct_eq(s(&a["old"]).as_bytes())) {
                    return Err("Текущий пароль неверный".into());
                }
                self.db["users"][me]["salt"] = a["salt"].clone();
                self.db["users"][me]["hash"] = a["hash"].clone();
                self.db["sessions"]
                    .as_object_mut()
                    .unwrap()
                    .retain(|t, v| t == token || v["uid"] != me);
                self.persist()?;
                Ok(json!(true))
            }
            ("GET", ["users", "search"]) => {
                let q = text(&a["q"], 40).to_lowercase();
                let q = q.trim_start_matches('@');
                if q.is_empty() {
                    return Ok(json!([]));
                }
                let mut hits = self.db["users"]
                    .as_object()
                    .unwrap()
                    .iter()
                    .filter(|(id, u)| {
                        *id != me
                            && (s(&u["login"]).contains(q)
                                || s(&u["name"]).to_lowercase().contains(q))
                    })
                    .collect::<Vec<_>>();
                hits.sort_by_key(|(_, u)| (u["login"] != q, s(&u["login"])));
                Ok(V::Array(
                    hits.into_iter()
                        .take(30)
                        .map(|(id, _)| {
                            let mut v = self.light(id, me);
                            v["relation"] = json!(self.relation(me, id));
                            v
                        })
                        .collect(),
                ))
            }
            ("GET", ["users", id]) => {
                Ok(self.full(&self.target(&json!({"id":id,"login":id}))?, me))
            }
            ("GET", ["friends"]) => {
                let mut people = self.people(&u["friends"], me, usize::MAX);
                people.sort_by_cached_key(|x| {
                    (
                        x["online"] != true,
                        x["status"]["playing"] != true,
                        s(&x["name"]).to_lowercase(),
                    )
                });
                Ok(
                    json!({"friends":people,"incoming":self.people(&u["inReq"],me,usize::MAX),"outgoing":self.people(&u["outReq"],me,usize::MAX)}),
                )
            }
            ("POST", ["friends", action]) => self.friend(me, action, b),
            ("POST", ["presence"]) => {
                self.status[me] = track(&b["track"])
                    .map(|t| json!({"track":t,"playing":b["playing"]==true,"at":now()}))
                    .unwrap_or_default();
                self.presence(me, false);
                Ok(json!(true))
            }
            (_, ["rooms", rest @ ..]) => self.room(me, m, rest, &a),
            _ => Err("404:Не найдено".into()),
        }
    }
    fn friend(&mut self, me: &str, action: &str, b: &V) -> Result<V> {
        let id = self.target(b)?;
        let other = id.as_str();
        let rel = self.relation(me, other);
        if rel == "self" {
            return Err("Это ты :)".into());
        }
        let action = if action == "request" && rel == "incoming" {
            "accept"
        } else {
            action
        };
        let users = &mut self.db["users"];
        let result = match action {
            "request" => {
                if rel == "friend" {
                    return Err("Вы уже друзья".into());
                }
                add(&mut users[me]["outReq"], other);
                add(&mut users[other]["inReq"], me);
                "outgoing"
            }
            "accept" | "decline" => {
                if action == "accept" && rel != "incoming" {
                    return Err("Заявки нет".into());
                }
                for (x, y) in [(me, other), (other, me)] {
                    for k in ["inReq", "outReq"] {
                        remove(&mut users[x][k], y)
                    }
                    if action == "accept" {
                        add(&mut users[x]["friends"], y)
                    }
                }
                if action == "accept" {
                    "friend"
                } else {
                    "none"
                }
            }
            "remove" => {
                remove(&mut users[me]["friends"], other);
                remove(&mut users[other]["friends"], me);
                "none"
            }
            _ => return Err("404:Не найдено".into()),
        };
        self.persist()?;
        if result == "none" {
            self.push(other, "friends", json!({"type":"sync"}))
        } else {
            let kind = if result == "friend" {
                "accepted"
            } else {
                "request"
            };
            self.push(
                other,
                "friends",
                json!({"type":kind,"from":self.light(me,other)}),
            );
            if result == "friend" {
                self.push(me, "friends", json!({"type":"sync"}))
            }
        }
        Ok(json!({"relation":result}))
    }
}
