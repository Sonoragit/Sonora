//! Desktop IPC, streaming export and the standalone or embedded HTTP server.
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
#[cfg(all(feature = "native", target_os = "linux"))]
mod native;
mod playlist;
mod providers;
mod queue;
mod server;
mod settings;
mod social;
mod sync;
mod tags;
mod views;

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
    use std::sync::atomic::{AtomicU64, Ordering};
    static SERIAL: AtomicU64 = AtomicU64::new(0);
    let tmp = path.with_file_name(format!(
        ".sonora-{}-{}-{}.json.tmp",
        std::process::id(),
        now(),
        SERIAL.fetch_add(1, Ordering::Relaxed)
    ));
    let mut opts = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let file = opts.create_new(true).write(true).open(&tmp)?;
    let written = (|| -> Result<()> {
        let mut file = io::BufWriter::new(file);
        serde_json::to_writer(&mut file, data)?;
        file.flush()?;
        file.get_ref().sync_all()?;
        drop(file);
        fs::rename(&tmp, path)?;
        Ok(())
    })();
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    written
}
fn main() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let mode = args.next();
    #[cfg(all(feature = "native", target_os = "linux"))]
    let mode = mode.or_else(|| Some("player".into()));
    let mode = mode.ok_or("missing mode")?;
    #[cfg(all(feature = "native", target_os = "linux"))]
    if mode == "player" {
        return native::run(args.map(std::path::PathBuf::from).collect());
    }
    let dir = std::path::PathBuf::from(
        args.next()
            .or_else(|| env::var_os("DATA"))
            .unwrap_or_else(|| "sonora-data".into()),
    );
    if mode == "serve" || mode == "host" {
        let host = env::var("HOST").unwrap_or_else(|_| "127.0.0.1".into());
        let port = env::var("PORT").unwrap_or_else(|_| "8787".into()).parse()?;
        fs::create_dir_all(&dir)?;
        return server::http::serve(&dir, &host, port, mode == "host");
    }
    fs::create_dir_all(&dir)?;
    if mode == "export" {
        return export::run(&dir, io::stdin().lock());
    }
    if mode != "desktop" {
        return Err("unknown mode".into());
    }
    let discord = discord::Discord::start();
    let mut social = None;
    let providers = providers::Pool::default();
    let folder = dir.clone();
    let scan = worker(move |paths| Ok(desktop::add_paths(&folder, &paths)));
    let render = worker(views::renderer());
    reply(&json!({"ready":true}))?;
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
        if providers.dispatch(&dir, &mut req)? {
            continue;
        }
        let id = req["id"].take();
        let data = req["data"].take();
        {
            let queue = match s(&req["op"]) {
                "addPaths" => Some(&scan),
                "render" => Some(&render),
                _ => None,
            };
            if let Some(queue) = queue {
                if queue.try_send((id.clone(), data)).is_err() {
                    reply(&json!({"id":id,"error":"Слишком много заданий"}))?;
                }
                continue;
            }
        }
        let op = s(&req["op"]);
        if op.starts_with("acc") || op == "net" {
            if social.is_none() {
                social = Some(social::Controller::open(&dir)?);
            }
            if let Some(api) = &social {
                api.dispatch(id, op, data);
            }
            continue;
        }
        let result = if op.starts_with("discord") {
            discord.handle(op, data)
        } else {
            desktop::handle(&dir, op, data)
        };
        reply(&response(id, result))?;
    }
    Ok(())
}

fn response(id: V, result: Result<V>) -> V {
    let mut msg = json!({"id":id});
    match result {
        Ok(data) => msg["data"] = data,
        Err(e) => msg["error"] = json!(e.to_string()),
    }
    msg
}

fn worker(
    mut job: impl FnMut(V) -> Result<V> + Send + 'static,
) -> std::sync::mpsc::SyncSender<(V, V)> {
    let (tx, rx) = std::sync::mpsc::sync_channel(8);
    std::thread::spawn(move || {
        for (id, data) in rx {
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| job(data)))
                .unwrap_or_else(|_| Err("Ошибка обработки данных".into()));
            if reply(&response(id, result)).is_err() {
                break;
            }
        }
    });
    tx
}

fn reply(msg: &V) -> io::Result<()> {
    let mut payload = serde_json::to_vec(msg)?;
    payload.push(b'\n');
    let mut stream = io::stdout().lock();
    stream.write_all(&payload)?;
    stream.flush()
}
