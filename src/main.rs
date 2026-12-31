//! Private JSON-lines protocol over inherited pipes. No listening socket or shell.
use serde_json::{json, Value as V};
use std::{
    env, fs,
    io::{self, BufRead, Write},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
mod controls;
mod desktop;
mod discord;
mod export;
mod lyrics;
mod media;
mod playlist;
mod providers;
mod queue;
mod server;
mod settings;
mod tags;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn s(v: &V) -> &str {
    v.as_str().unwrap_or("")
}
fn list(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn num(v: &V) -> u64 {
    v.as_u64().unwrap_or_default()
}
fn read(path: &Path) -> Result<V> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
fn save(path: &Path, data: &V) -> Result<()> {
    let tmp = path.with_extension("json.tmp");
    let mut opts = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = io::BufWriter::new(opts.create(true).write(true).truncate(true).open(&tmp)?);
    serde_json::to_writer(&mut file, data)?;
    file.flush()?;
    file.get_ref().sync_all()?;
    drop(file);
    fs::rename(tmp, path)?;
    Ok(())
}
fn main() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let mode = args.next().ok_or("missing mode")?;
    let dir = std::path::PathBuf::from(args.next().ok_or("missing data directory")?);
    fs::create_dir_all(&dir)?;
    if mode == "export" {
        return export::run(&dir, io::stdin().lock());
    }
    let mut server = match mode.to_str() {
        Some("server") => Some(server::Server::open(&dir)?),
        Some("desktop") => None,
        _ => return Err("unknown mode".into()),
    };
    let mut out = io::BufWriter::new(io::stdout());
    let discord = server.is_none().then(discord::Discord::start);
    let providers = providers::Pool::default();
    // Serialise import jobs, but keep playback commands and network responses
    // responsive while their directory scans run on a bounded worker pool.
    let (scan_tx, scan_rx) = std::sync::mpsc::sync_channel::<(V, V)>(8);
    if server.is_none() {
        let folder = dir.clone();
        std::thread::spawn(move || {
            for (id, paths) in scan_rx {
                let mut message = json!({"id":id});
                match std::panic::catch_unwind(|| desktop::add_paths(&folder, &paths)) {
                    Ok(items) => message["data"] = items,
                    Err(_) => message["error"] = json!("Ошибка при чтении файлов"),
                }
                if reply(&message).is_err() {
                    break;
                }
            }
        });
    }
    writeln!(out, "{}", json!({"ready":true}))?;
    out.flush()?;
    for line in io::stdin().lock().lines() {
        let line = line?;
        let mut req: V = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => {
                // JSON.stringify emits the correlation id first.
                let id = line
                    .strip_prefix("{\"id\":")
                    .and_then(|rest| rest.split(',').next()?.parse::<u64>().ok());
                reply(&json!({"id":id,"error":"Неверный формат данных"}))?;
                continue;
            }
        };
        if server.is_none() && providers.dispatch(&mut req)? {
            continue;
        }
        let id = req["id"].take();
        let data = req["data"].take();
        if server.is_none() && req["op"] == "addPaths" {
            if scan_tx.try_send((id.clone(), data)).is_err() {
                reply(&json!({"id":id,"error":"Слишком много заданий импорта"}))?;
            }
            continue;
        }
        let result = if let Some(state) = server.as_mut() {
            state.handle(s(&req["op"]), data)
        } else {
            let op = s(&req["op"]);
            if op.starts_with("discord") {
                discord.as_ref().unwrap().handle(op, data)
            } else {
                desktop::handle(&dir, op, data)
            }
        };
        let mut response = match result {
            Ok(data) => {
                let mut msg = json!({"id":id});
                msg["data"] = data;
                msg
            }
            Err(e) => json!({"id":id,"error":e.to_string()}),
        };
        if let Some(state) = server.as_mut() {
            response["events"] = V::Array(std::mem::take(&mut state.events));
        }
        reply(&response)?;
    }
    Ok(())
}

fn reply(msg: &V) -> io::Result<()> {
    let mut out = io::BufWriter::new(io::stdout().lock());
    serde_json::to_writer(&mut out, msg)?;
    writeln!(out)?;
    out.flush()
}
