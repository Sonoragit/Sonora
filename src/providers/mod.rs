//! Network I/O stays on the Electron session (proxy, cookies, OAuth).
//! Each provider task has at most one in-flight request. Responses are
//! correlated independently, so a slow remote never blocks the library.
use super::*;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::{mpsc, Arc, Mutex};
mod lyrics;
mod soundcloud;
mod vk;
type Jobs = HashMap<u64, mpsc::Sender<V>>;
#[derive(Default)]
pub struct Pool(Arc<Mutex<Jobs>>);
impl Pool {
    pub fn dispatch(&self, dir: &Path, msg: &mut V) -> Result<bool> {
        if let Some(id) = msg["reply"].as_u64() {
            if let Some(tx) = self.0.lock().unwrap().get(&id) {
                let _ = tx.send(msg.take());
            }
            return Ok(true);
        }
        if msg["op"] != "provider" {
            return Ok(false);
        }
        let id = num(&msg["id"]);
        let jobs = self.0.clone();
        let (tx, rx) = mpsc::channel();
        {
            let mut active = jobs.lock().unwrap();
            if active.len() >= 24 {
                reply(&json!({"id":id,"error":"Слишком много одновременных запросов"}))?;
                return Ok(true);
            }
            active.insert(id, tx);
        }
        let data = msg["data"].take();
        let dir = dir.to_path_buf();
        std::thread::spawn(move || {
            let client = Client { id, rx };
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let op = s(&data["name"]);
                let arg = &data["arg"];
                if op == "lyrics" {
                    client.lyrics(&dir, arg)
                } else if op.starts_with("vk") {
                    client.vk_command(op, arg, &data["user"])
                } else {
                    client.sc_command(op, arg, &data)
                }
            }));
            jobs.lock().unwrap().remove(&id);
            let mut msg = json!({"id":id});
            match result {
                Ok(Ok(value)) => msg["data"] = value,
                Ok(Err(err)) => msg["error"] = json!(err.to_string()),
                Err(_) => msg["error"] = json!("Неверный ответ сервиса"),
            }
            let _ = reply(&msg);
        });
        Ok(true)
    }
}
struct Client {
    id: u64,
    rx: mpsc::Receiver<V>,
}
impl Client {
    fn ask(&self, op: &str, args: V) -> Result<V> {
        reply(&json!({"id":self.id,"request":op,"args":args}))?;
        let mut r = self
            .rx
            .recv_timeout(std::time::Duration::from_secs(90))
            .map_err(|_| "Сервис не ответил вовремя.")?;
        if let Some(e) = r["error"].as_str() {
            return Err(e.into());
        }
        Ok(r["data"].take())
    }
}
fn string(v: &V) -> String {
    if v.is_number() {
        v.to_string()
    } else {
        s(v).to_owned()
    }
}
fn fallback<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.is_empty() {
        b
    } else {
        a
    }
}
