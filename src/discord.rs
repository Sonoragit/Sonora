//! Discord local IPC. A single worker owns the writer and coalesces player
//! updates. A reader per connection handles the Discord ping/ready stream.
use super::*;
#[cfg(windows)]
use std::fs::File as Pipe;
use std::io::Read;
#[cfg(unix)]
use std::os::unix::net::UnixStream as Pipe;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

fn connect(i: usize) -> io::Result<Pipe> {
    #[cfg(unix)]
    {
        let path = ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"]
            .iter()
            .find_map(|k| env::var_os(k).filter(|s| !s.is_empty()))
            .map(std::path::PathBuf::from)
            .unwrap_or_else(env::temp_dir)
            .join(format!("discord-ipc-{i}"));
        let socket = Pipe::connect(path)?;
        socket.set_write_timeout(Some(Duration::from_secs(2)))?;
        Ok(socket)
    }
    #[cfg(windows)]
    {
        fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(format!(r"\\.\pipe\discord-ipc-{i}"))
    }
}
fn write_frame(mut pipe: impl Write, op: u32, body: &V) -> io::Result<()> {
    let data = serde_json::to_vec(body)?;
    let mut packet = Vec::with_capacity(data.len() + 8);
    packet.extend_from_slice(&op.to_le_bytes());
    packet.extend_from_slice(&(data.len() as u32).to_le_bytes());
    packet.extend_from_slice(&data);
    pipe.write_all(&packet)
}
fn read_frame(mut pipe: impl Read) -> io::Result<(u32, V)> {
    let mut word = [0u8; 4];
    pipe.read_exact(&mut word)?;
    let op = u32::from_le_bytes(word);
    pipe.read_exact(&mut word)?;
    let n = u32::from_le_bytes(word) as usize;
    if n > 1 << 20 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Discord frame too large",
        ));
    }
    let mut data = vec![0; n];
    pipe.read_exact(&mut data)?;
    Ok((op, serde_json::from_slice(&data)?))
}
fn cut(raw: &str) -> String {
    let mut chars = raw.trim().chars();
    let mut result = chars.by_ref().take(128).collect::<String>();
    if chars.next().is_some() {
        result.pop();
        result.push('…')
    }
    if result.chars().count() < 2 {
        result.push_str("  ")
    }
    result
}
fn activity(t: &V, p: &V, legacy: bool) -> V {
    let playing = t["playing"] == true;
    let title = s(&t["title"]);
    if title.is_empty() || (!playing && p["showPaused"] != true) {
        return V::Null;
    }
    let artist = s(&t["artist"]);
    let mut info = json!({"details":cut(title),"instance":false,"assets":{"large_image":"logo","large_text":"Sonora"}});
    if !legacy {
        info["type"] = json!(2);
        info["status_display_type"] = json!(2)
    }
    info["state"] = if playing {
        json!(cut(if artist.is_empty() { "Sonora" } else { artist }))
    } else {
        json!(cut(&format!(
            "⏸ {}",
            if artist.is_empty() {
                "На паузе"
            } else {
                artist
            }
        )))
    };
    if p["showCover"] != false && s(&t["artwork"]).starts_with("https://") {
        let album = s(&t["album"]);
        info["assets"] = json!({"large_image":t["artwork"],"large_text":cut(if album.is_empty(){title}else{album})})
    }
    let duration = t["duration"].as_f64().unwrap_or_default();
    if playing && duration > 0. {
        let start =
            t["at"].as_f64().unwrap_or_default() - t["position"].as_f64().unwrap_or_default();
        info["timestamps"] =
            json!({"start":start.round() as i64,"end":(start+duration).round() as i64});
    }
    let url = s(&t["url"]);
    if p["buttons"] != false
        && [
            "https://soundcloud.com/",
            "https://www.soundcloud.com/",
            "https://m.soundcloud.com/",
        ]
        .iter()
        .any(|prefix| url.starts_with(prefix))
    {
        info["buttons"] = json!([{"label":"Слушать на SoundCloud","url":url.chars().take(512).collect::<String>()}]);
    }
    info
}
enum Event {
    Configure(V),
    Update(V),
    Packet(u64, u32, V),
    Closed(u64),
    Stop,
}
pub struct Discord(Sender<Event>);
impl Discord {
    pub fn start() -> Self {
        let (tx, rx) = mpsc::channel();
        let writer = tx.clone();
        std::thread::spawn(move || worker(rx, writer));
        Self(tx)
    }
    pub fn handle(&self, op: &str, data: V) -> Result<V> {
        let event = match op {
            "discordConfigure" => Event::Configure(data),
            "discordUpdate" => Event::Update(data),
            "discordStop" => Event::Stop,
            _ => return Err("Неизвестная команда Discord".into()),
        };
        self.0.send(event).map_err(|_| "Discord RPC остановлен")?;
        Ok(json!(true))
    }
}
fn status(status: &str, detail: &str) {
    let (user, msg) = if status == "on" {
        (detail, "")
    } else {
        ("", detail)
    };
    let _ = reply(&json!({"notify":"discord","data":{"status":status,"user":user,"msg":msg}}));
}
fn close(pipe: &mut Option<Pipe>) {
    if let Some(mut writer) = pipe.take() {
        let _ = write_frame(&mut writer, 2, &json!({}));
        #[cfg(unix)]
        let _ = writer.shutdown(std::net::Shutdown::Both);
    }
}
fn open(client: &str, tx: &Sender<Event>, generation: u64) -> Option<Pipe> {
    for i in 0..10 {
        let Ok(mut writer) = connect(i) else { continue };
        if write_frame(&mut writer, 0, &json!({"v":1,"client_id":client})).is_err() {
            continue;
        }
        let mut reader = writer.try_clone().ok()?;
        let tx = tx.clone();
        std::thread::spawn(move || {
            while let Ok((op, msg)) = read_frame(&mut reader) {
                if tx.send(Event::Packet(generation, op, msg)).is_err() || op == 2 {
                    break;
                }
            }
            let _ = tx.send(Event::Closed(generation));
        });
        return Some(writer);
    }
    None
}
fn worker(rx: Receiver<Event>, tx: Sender<Event>) {
    let mut pipe: Option<Pipe> = None;
    let (mut prefs, mut track, mut last) = (V::Null, V::Null, V::Null);
    let (mut enabled, mut ready, mut legacy) = (false, false, false);
    let (mut generation, mut nonce) = (0, 0u64);
    let mut deadline = Instant::now();
    let mut earliest = deadline;
    loop {
        let time = Instant::now();
        let delay = if enabled {
            deadline.saturating_duration_since(time)
        } else {
            Duration::from_secs(3600)
        };
        match rx.recv_timeout(delay) {
            Ok(Event::Stop) | Err(RecvTimeoutError::Disconnected) => break,
            Ok(Event::Configure(p)) => {
                let id = s(&p["clientId"]);
                enabled = p["enabled"] == true
                    && (15..=22).contains(&id.len())
                    && id.bytes().all(|b| b.is_ascii_digit());
                if !enabled || p["clientId"] != prefs["clientId"] {
                    generation += 1;
                    close(&mut pipe);
                    ready = false;
                    legacy = false;
                    last = V::Null;
                }
                if !enabled {
                    status("off", "")
                }
                deadline = Instant::now().max(earliest);
                prefs = p;
            }
            Ok(Event::Update(mut t)) => {
                if t.is_object() {
                    t["at"] = json!(now())
                }
                track = t;
                if ready {
                    deadline = (Instant::now() + Duration::from_millis(900)).max(earliest)
                }
            }
            Ok(Event::Packet(g, op, msg)) if g == generation => {
                if op == 3 {
                    if let Some(socket) = &mut pipe {
                        let _ = write_frame(socket, 4, &msg);
                    }
                } else if op == 2 {
                    status("badid", s(&msg["message"]));
                    enabled = false;
                    ready = false;
                    generation += 1;
                    close(&mut pipe);
                } else if msg["evt"] == "READY" {
                    ready = true;
                    status("on", s(&msg["data"]["user"]["username"]));
                    deadline = (Instant::now() + Duration::from_millis(300)).max(earliest);
                } else if msg["evt"] == "ERROR" && msg["cmd"] == "SET_ACTIVITY" && !legacy {
                    legacy = true;
                    last = V::Null;
                    deadline = Instant::now().max(earliest);
                }
            }
            Ok(Event::Closed(g)) if g == generation => {
                ready = false;
                pipe = None;
                last = V::Null;
                if enabled {
                    status("reconnect", "");
                    deadline = Instant::now() + Duration::from_secs(15)
                }
            }
            Ok(_) => {}
            Err(RecvTimeoutError::Timeout) if enabled => {
                if !ready {
                    generation += 1;
                    close(&mut pipe);
                    pipe = open(s(&prefs["clientId"]), &tx, generation);
                    if pipe.is_none() {
                        status("nodiscord", "")
                    }
                    deadline = Instant::now() + Duration::from_secs(20);
                    continue;
                }
                let act = activity(&track, &prefs, legacy);
                let mut key = act.clone();
                if let Some(ts) = key["timestamps"]["start"].as_f64() {
                    key["timestamps"] = json!((ts / 3000.).round() as i64)
                }
                deadline = Instant::now() + Duration::from_secs(3600);
                if key == last {
                    continue;
                }
                nonce += 1;
                let mut frame = json!({"cmd":"SET_ACTIVITY","args":{"pid":prefs["pid"]},"nonce":nonce.to_string()});
                if !act.is_null() {
                    frame["args"]["activity"] = act
                }
                if let Some(socket) = &mut pipe {
                    if write_frame(socket, 1, &frame).is_ok() {
                        last = key;
                        earliest = Instant::now() + Duration::from_secs(4);
                    } else {
                        let _ = tx.send(Event::Closed(generation));
                    }
                }
            }
            Err(_) => {}
        }
    }
    close(&mut pipe)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frame_boundaries() {
        let mut wire = Vec::new();
        let obj = json!({"evt":"READY","user":"Тест"});
        write_frame(&mut wire, 1, &obj).unwrap();
        assert_eq!(read_frame(&wire[..]).unwrap(), (1, obj));
        assert!(read_frame(&wire[..7]).is_err());
    }
    #[test]
    fn activity_visibility() {
        let mut t = json!({"title":"A","playing":false,"duration":2500,"at":10000,"position":500,"artwork":"sonora://private"});
        assert!(activity(&t, &V::Null, false).is_null());
        t["playing"] = json!(true);
        let a = activity(&t, &json!({}), false);
        assert_eq!(a["timestamps"]["end"], 12000);
        assert_eq!(a["assets"]["large_image"], "logo");
        assert!(activity(&t, &V::Null, true).get("type").is_none())
    }
}
