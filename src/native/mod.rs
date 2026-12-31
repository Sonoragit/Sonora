//! Single-process desktop client. No renderer, Node runtime or child IPC.
use super::*;
use providers::network::{media_url, vk_url, Transport};
use std::{path::PathBuf, sync::mpsc, time::Instant};
mod actions;
mod audio;
mod paint;
mod ui;
mod window;

#[derive(Copy, Clone, PartialEq, Debug)]
enum Page {
    Now,
    Search,
    Import,
    Files,
    Library,
    Settings,
    List,
    Eq,
    Lyrics,
}
#[derive(Clone, Copy, PartialEq, Debug)]
enum Action {
    Page(Page),
    Prompt,
    Provider,
    AddFiles(bool),
    Choose(usize),
    Like(usize),
    LikeCurrent,
    Playlist(usize),
    NewPlaylist,
    AddCurrent,
    SaveList,
    Queue(&'static str),
    Toggle,
    Volume,
    Seek,
    Mute,
    Key,
    Setting(&'static str),
    Band(usize),
    Line(usize),
    Minimize,
    Maximize,
    Close,
    Drag,
    Mini,
    Collapse,
    More,
    OpenUrl,
    Append(usize),
}
enum Response {
    Results(V),
    Files(V, bool),
    Stream(V),
    Image(Vec<u8>),
    Lyrics(V),
}
#[derive(Clone, Copy, PartialEq)]
enum Task {
    Browse,
    Scan,
    Playback,
    Cover,
    Lyrics,
}
struct Message(Task, u64, std::result::Result<Response, String>);

struct App {
    dir: PathBuf,
    settings: V,
    library: V,
    audio: audio::Player,
    net: Transport,
    tx: mpsc::Sender<Message>,
    rx: mpsc::Receiver<Message>,
    pending: usize,
    generation: u64,
    browse: u64,
    next_format: usize,
    seek_pending: u64,
    page: Page,
    offset: usize,
    query: String,
    vk: bool,
    results: Vec<V>,
    heading: String,
    queue: Vec<V>,
    original: Vec<usize>,
    index: usize,
    source: String,
    repeat: String,
    shuffle: bool,
    position: u64,
    duration: u64,
    muted: bool,
    loading: bool,
    cover: Option<paint::Image>,
    backdrop: Option<paint::Image>,
    lyrics: V,
    lyrics_pending: bool,
    notice: String,
    notice_at: Instant,
    last_save: Instant,
    dirty: bool,
    mini: bool,
    discord: Option<discord::Discord>,
}

fn local_url(path: &Path) -> Result<String> {
    Ok(reqwest::Url::from_file_path(path.canonicalize()?)
        .map_err(|_| "Неверный путь")?
        .to_string())
}
fn profile() -> Result<PathBuf> {
    if let Some(p) = env::var_os("SONORA_PROFILE") {
        return Ok(p.into());
    }
    let root = env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|p| PathBuf::from(p).join(".config")))
        .ok_or("Не найден профиль")?;
    Ok(root.join("Sonora"))
}
pub fn run(paths: Vec<PathBuf>) -> Result<()> {
    let dir = profile()?;
    fs::create_dir_all(&dir)?;
    let snapshot = env::var_os("SONORA_SNAPSHOT");
    if snapshot.is_none() {
        window::initialize()?
    }
    let mut app = App::new(dir, snapshot.is_some())?;
    if let Some(file) = snapshot {
        return paint::snapshot(Path::new(&file), 1220, 780, |c| {
            ui::draw(&app, c, 1220., 780., None);
        });
    }
    if !paths.is_empty() {
        app.scan(paths, true)?
    }
    window::run(app)
}
impl App {
    fn new(dir: PathBuf, silent: bool) -> Result<Self> {
        let config = dir.join("settings.json");
        if config.try_exists()? && !read(&config)?.is_object() {
            return Err("Повреждены настройки Sonora".into());
        }
        let settings = settings::init(&dir, Path::new(""))?["settings"].take();
        let library = desktop::handle(&dir, "getLibrary", V::Null)?;
        let mut state = if settings["resume"] == true {
            desktop::handle(&dir, "getState", V::Null)?
        } else {
            V::Null
        };
        let queue = match state.get_mut("queue").map(V::take).unwrap_or_default() {
            V::Array(q) => q.into_iter().filter(V::is_object).collect::<Vec<_>>(),
            _ => vec![],
        };
        let index = (num(&state["idx"]) as usize).min(queue.len().saturating_sub(1));
        let duration = queue.get(index).map_or(0, |t| num(&t["duration"]));
        let position = num(&state["pos"]);
        let audio = audio::Player::new(silent)?;
        audio.volume(settings["volume"].as_f64().unwrap_or(0.8));
        let eq_error = if settings["eqOn"] == true {
            audio.equalizer(&settings).err()
        } else {
            None
        };
        let id = env::var("SONORA_CLIENT_ID").unwrap_or_else(|_| s(&settings["client_id"]).into());
        let net = Transport::new(id, s(&settings["vkToken"]))?;
        let (tx, rx) = mpsc::channel();
        let page = match s(&settings["startView"]) {
            "search" => Page::Search,
            "files" => Page::Files,
            "library" => Page::Library,
            _ => Page::Now,
        };
        let mut a = Self {
            dir,
            settings,
            library,
            audio,
            net,
            tx,
            rx,
            pending: 0,
            generation: 0,
            browse: 0,
            next_format: 0,
            seek_pending: 0,
            page,
            offset: 0,
            query: String::new(),
            vk: false,
            results: vec![],
            heading: String::new(),
            original: (0..queue.len()).collect(),
            queue,
            index,
            source: s(&state["source"]["title"]).into(),
            repeat: state["repeat"].as_str().unwrap_or("off").into(),
            shuffle: state["shuffle"] == true,
            position,
            duration,
            muted: false,
            loading: false,
            cover: None,
            backdrop: None,
            lyrics: V::Null,
            lyrics_pending: false,
            notice: String::new(),
            notice_at: Instant::now(),
            last_save: Instant::now(),
            dirty: false,
            mini: false,
            discord: None,
        };
        if let Some(err) = eq_error {
            a.note(err)
        }
        if !silent && !a.queue.is_empty() {
            if a.settings["autoPlayOnStart"] == true {
                if let Err(err) = a.load(0, position) {
                    a.note(err)
                }
            } else {
                a.art();
            }
        }
        Ok(a)
    }
    fn note(&mut self, msg: impl ToString) {
        self.notice = msg.to_string();
        self.notice_at = Instant::now()
    }
    fn current(&self) -> &V {
        self.queue.get(self.index).unwrap_or(&V::Null)
    }
    fn rows(&self) -> &[V] {
        match self.page {
            Page::Now => &self.queue,
            Page::Files => list(&self.library["files"]),
            Page::Library => list(&self.library["liked"]),
            Page::List | Page::Search | Page::Import => &self.results,
            _ => &[],
        }
    }
    fn playlists(&self) -> impl Iterator<Item = &V> {
        list(&self.library["local"])
            .iter()
            .chain(list(&self.library["playlists"]))
    }
    fn page(&mut self, page: Page) {
        self.page = page;
        self.offset = 0;
        self.notice.clear()
    }
    fn submit(
        &mut self,
        task: Task,
        work: impl FnOnce() -> Result<Response> + Send + 'static,
    ) -> Result<()> {
        if self.pending >= 8 || task == Task::Cover && self.pending >= 4 {
            return Err("Подождите завершения запросов".into());
        }
        let tx = self.tx.clone();
        let id = if task == Task::Browse {
            self.browse
        } else {
            self.generation
        };
        std::thread::Builder::new().spawn(move || {
            let result = work().map_err(|e| e.to_string());
            let _ = tx.send(Message(task, id, result));
        })?;
        self.pending += 1;
        Ok(())
    }
    fn scan(&mut self, paths: Vec<PathBuf>, play: bool) -> Result<()> {
        let dir = self.dir.clone();
        self.note("Читаю аудиофайлы…");
        self.submit(Task::Scan, move || {
            Ok(Response::Files(
                desktop::add_paths(&dir, &json!(paths)),
                play,
            ))
        })
    }
    fn search(&mut self, input: String, more: bool) -> Result<()> {
        let search = self.page == Page::Search;
        let vk = self.vk;
        let arg = if search && !vk {
            json!({"q":input,"offset":if more{self.results.len()}else{0}})
        } else {
            json!(input)
        };
        self.query = input;
        if !more {
            self.results.clear();
            self.offset = 0;
            self.heading.clear()
        }
        self.browse += 1;
        let net = self.net.clone();
        let config = json!({"likesCount":self.settings["likesCount"]});
        self.note(if vk {
            "Запрос к ВКонтакте…"
        } else {
            "Запрос к SoundCloud…"
        });
        self.submit(Task::Browse, move || {
            let op = match (vk, search) {
                (true, true) => "vkSearch",
                (true, false) => "vkResolve",
                (false, true) => "search",
                _ => "resolve",
            };
            let mut r = net.command(op, &arg, &config)?;
            r["append"] = json!(more);
            Ok(Response::Results(r))
        })
    }
    fn request_lyrics(&mut self) -> Result<()> {
        if self.lyrics_pending || !self.lyrics.is_null() || self.current().is_null() {
            return Ok(());
        }
        let t = self.current().clone();
        let dir = self.dir.clone();
        let net = self.net.clone();
        self.submit(Task::Lyrics, move || {
            Ok(Response::Lyrics(net.lyrics(&dir, &t)?))
        })?;
        self.lyrics_pending = true;
        Ok(())
    }
    fn art(&mut self) {
        self.cover = None;
        self.backdrop = None;
        let raw = s(&self.current()["artwork"]).to_string();
        if raw.is_empty() {
            return;
        }
        let net = self.net.clone();
        let _ = self.submit(Task::Cover, move || {
            if let Some(rest) = raw.strip_prefix("sonora://media/") {
                let key = rest.split('?').next();
                let m = media::resolve(&json!({"key":key}))?;
                let path = Path::new(s(&m["path"]));
                if path.metadata()?.len() > 8 * 1024 * 1024 {
                    return Err("Большая обложка".into());
                }
                Ok(Response::Image(fs::read(path)?))
            } else {
                Ok(Response::Image(net.artwork(&raw)?))
            }
        });
    }
    fn load(&mut self, skip: usize, pos: u64) -> Result<()> {
        self.audio.stop();
        self.loading = false;
        self.generation += 1;
        self.next_format = 0;
        self.seek_pending = pos;
        self.position = pos;
        self.duration = num(&self.current()["duration"]);
        self.dirty = true;
        self.notice.clear();
        self.lyrics_pending = false;
        if skip == 0 {
            self.lyrics = V::Null;
        }
        if self.page == Page::Lyrics {
            self.page(Page::Now)
        }
        if skip == 0 {
            self.art();
        }
        let t = self.current();
        if t.is_null() {
            return Err("Добавьте трек в очередь".into());
        }
        if t["source"] == "local" {
            let url = local_url(Path::new(s(&t["path"])))?;
            self.audio.open(&url)?;
            self.presence();
        } else if t["source"] == "vk" {
            let net = self.net.clone();
            let id = s(&t["vkId"]).to_owned();
            self.submit(Task::Playback, move || {
                Ok(Response::Stream(net.vk_stream(&id)?))
            })?;
            self.loading = true;
        } else {
            let net = self.net.clone();
            let arg = json!({"id":t["id"],"skip":skip});
            let settings = json!({"quality":self.settings["quality"]});
            self.submit(Task::Playback, move || {
                Ok(Response::Stream(net.command("stream", &arg, &settings)?))
            })?;
            self.loading = true;
        }
        Ok(())
    }
    fn receive(&mut self, msg: Message) -> Result<()> {
        let Message(task, id, result) = msg;
        self.pending -= 1;
        if matches!(task, Task::Playback | Task::Cover | Task::Lyrics) && id != self.generation
            || task == Task::Browse && id != self.browse
        {
            return Ok(());
        }
        if task == Task::Lyrics {
            self.lyrics_pending = false
        }
        if task == Task::Playback {
            self.loading = false;
            if result.is_err() {
                self.presence();
            }
        }
        if task == Task::Cover && result.is_err() {
            return Ok(());
        }
        match result? {
            Response::Lyrics(r) => self.lyrics = r,
            Response::Stream(r) => {
                let url = if r["source"] == "vk" {
                    vk_url(s(&r["url"]))?
                } else {
                    media_url(s(&r["url"]))?
                };
                let next = num(&r["index"]) + 1;
                if next < num(&r["total"]) && next < 5 {
                    self.next_format = next as usize
                }
                self.audio.open(url.as_str())?;
                self.presence();
            }
            Response::Image(bytes) => {
                self.cover = paint::Image::cover(&bytes);
                self.backdrop = self.cover.as_ref().and_then(|image| image.small(5));
            }
            Response::Files(rows, play) => {
                if list(&rows).is_empty() {
                    return Err("Аудиофайлы не найдены".into());
                }
                let files = self.library["files"]
                    .as_array_mut()
                    .ok_or("Ошибка библиотеки")?;
                let mut ids = files
                    .iter()
                    .map(|t| s(&t["id"]).to_owned())
                    .collect::<std::collections::HashSet<_>>();
                for t in list(&rows) {
                    if ids.insert(s(&t["id"]).into()) {
                        files.push(t.clone())
                    }
                }
                self.save_library()?;
                if play {
                    self.results = list(&rows).to_vec();
                    self.heading = "Мои файлы".into();
                    self.page(Page::List);
                    self.choose(0)?
                } else {
                    self.page(Page::Files)
                }
            }
            Response::Results(mut r) => {
                self.notice.clear();
                self.heading = r["title"].as_str().unwrap_or(&self.query).to_owned();
                if r["append"] != true {
                    self.results.clear()
                }
                let key = if r["tracks"].is_array() {
                    "tracks"
                } else {
                    "items"
                };
                if let V::Array(v) = r[key].take() {
                    self.results.extend(v)
                }
                if self.results.is_empty() {
                    self.note("Ничего не найдено")
                }
            }
        }
        Ok(())
    }
    fn choose(&mut self, i: usize) -> Result<()> {
        if i >= self.rows().len() {
            return Ok(());
        }
        if self.page != Page::Now {
            let flags = self
                .rows()
                .iter()
                .map(|t| {
                    if t["streamable"] == false {
                        0
                    } else if t["snippet"] == true {
                        2
                    } else {
                        1
                    }
                })
                .collect::<Vec<_>>();
            let plan = queue::apply(
                &json!({"action":"play","flags":flags,"pos":i,"skip":self.settings["skipPreviews"],"shuffle":self.shuffle,"seed":now()}),
            )?;
            let indices = list(&plan["order"])
                .iter()
                .map(|j| num(j) as usize)
                .collect::<Vec<_>>();
            self.queue = indices.iter().map(|&j| self.rows()[j].clone()).collect();
            self.original = indices;
            self.source = match self.page {
                Page::Files => "Мои файлы",
                Page::Library => "Избранное",
                _ => &self.heading,
            }
            .into();
            self.index = num(&plan["idx"]) as usize;
        } else {
            self.index = i
        }
        self.page(Page::Now);
        self.offset = self.index;
        self.load(0, 0)
    }
    fn queue_action(&mut self, action: &str, auto: bool) -> Result<()> {
        let plan = queue::apply(
            &json!({"action":action,"idx":self.index,"len":self.queue.len(),"seed":now(),
            "auto":auto,"repeat":self.repeat,"shuffle":self.shuffle,"restart":self.position>3500,"original":self.original}),
        )?;
        if let Some(order) = plan["order"].as_array() {
            let mut old = std::mem::take(&mut self.queue);
            self.queue = order.iter().map(|i| old[num(i) as usize].take()).collect();
            self.original = order
                .iter()
                .map(|i| self.original[num(i) as usize])
                .collect();
        }
        self.index = num(&plan["idx"]) as usize;
        self.offset = if self.page == Page::Now {
            self.index
        } else {
            self.offset
        };
        if let Some(mode) = plan["repeat"].as_str() {
            self.repeat = mode.into()
        }
        if let Some(sh) = plan["shuffle"].as_bool() {
            self.shuffle = sh
        }
        self.dirty = true;
        match s(&plan["effect"]) {
            "load" | "replay" => self.load(0, 0)?,
            "rewind" => self.seek(0)?,
            "stop" => {
                self.position = 0;
                self.presence()
            }
            _ => {}
        }
        Ok(())
    }
    fn seek(&mut self, pos: u64) -> Result<()> {
        if self.audio.active() && !self.audio.seek(pos) {
            return Err("Перемотка недоступна".into());
        }
        self.position = pos;
        self.dirty = true;
        if self.loading {
            self.seek_pending = pos
        }
        self.presence();
        Ok(())
    }
    fn save_library(&self) -> Result<()> {
        desktop::handle(&self.dir, "saveLibrary", self.library.clone())?;
        Ok(())
    }
    fn save_settings(&self) -> Result<()> {
        save(&self.dir.join("settings.json"), &self.settings)
    }
    fn save_state(&mut self) -> Result<()> {
        if self.dirty {
            let from = self.index.saturating_sub(200);
            let end = (from + 600).min(self.queue.len());
            save(
                &self.dir.join("state.json"),
                &json!({"queue":&self.queue[from..end],"idx":self.index-from,
                "source":{"title":self.source},"repeat":self.repeat,"shuffle":self.shuffle,"pos":self.position}),
            )?;
            self.dirty = false;
            self.last_save = Instant::now();
        }
        Ok(())
    }
    fn presence(&mut self) {
        if self.settings["discordRpc"] != true || self.current().is_null() {
            if let Some(d) = self.discord.take() {
                let _ = d.handle("discordStop", V::Null);
            }
            return;
        }
        if self.discord.is_none() {
            let d = discord::Discord::start();
            let id = s(&self.settings["discordClientId"]);
            let _=d.handle("discordConfigure",json!({"enabled":true,"pid":std::process::id(),
                "clientId":if id.is_empty(){"1587912410231214226"}else{id},
                "buttons":self.settings["discordButtons"],"showPaused":self.settings["discordShowPaused"],"showCover":self.settings["discordCover"]}));
            self.discord = Some(d);
        }
        let mut t = self.current().clone();
        if !t.is_object() {
            return;
        }
        t["playing"] = json!(self.audio.playing);
        t["position"] = json!(self.position);
        t["at"] = json!(now());
        if let Some(d) = &self.discord {
            let _ = d.handle("discordUpdate", t);
        }
    }
    fn tick(&mut self) -> bool {
        let mut redraw = false;
        if !self.notice.is_empty() && self.notice_at.elapsed().as_secs() >= 6 {
            self.notice.clear();
            redraw = true
        }
        while let Ok(msg) = self.rx.try_recv() {
            if let Err(e) = self.receive(msg) {
                self.note(e)
            }
            redraw = true;
        }
        if self.audio.active() {
            let result = match self.audio.poll() {
                Ok(true) => {
                    redraw = true;
                    self.queue_action("next", true)
                }
                Err(_) if self.next_format > 0 => self.load(self.next_format, self.position),
                Err(e) => Err(e),
                Ok(false) => {
                    let (p, d) = self.audio.position();
                    if d > 0 {
                        self.duration = d
                    }
                    if self.seek_pending != 0 {
                        if self.audio.seek(self.seek_pending) || p > 1000 {
                            self.seek_pending = 0;
                        }
                    } else if self.position != p {
                        self.position = p;
                        self.dirty = true;
                    }
                    Ok(())
                }
            };
            if let Err(e) = result {
                self.note(e);
                redraw = true;
                self.presence()
            }
        }
        if self.last_save.elapsed().as_secs() >= 20 && self.dirty {
            if let Err(e) = self.save_state() {
                self.last_save = Instant::now();
                self.note(e);
                redraw = true
            }
        }
        redraw
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        sync::atomic::{AtomicUsize, Ordering},
        time::Duration,
    };

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Result<Self> {
            static N: AtomicUsize = AtomicUsize::new(0);
            let dir = env::temp_dir().join(format!(
                "sonora-fixture-{}-{}-{}",
                std::process::id(),
                now(),
                N.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&dir)?;
            save(
                &dir.join("settings.json"),
                &json!({"discordRpc":false,"extra":"preserve"}),
            )?;
            Ok(Self(dir))
        }
        fn app(&self) -> Result<App> {
            App::new(self.0.clone(), true)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn old_stream_and_search_replies_cannot_replace_newer_choices() -> Result<()> {
        let dir = Fixture::new()?;
        let mut a = dir.app()?;
        a.generation = 3;
        a.browse = 7;
        a.loading = true;
        a.pending = 3;
        a.receive(Message(
            Task::Playback,
            1,
            Ok(Response::Stream(json!({"url":"file:///wrong"}))),
        ))?;
        a.receive(Message(
            Task::Browse,
            6,
            Ok(Response::Results(json!({"items":[{"id":11}]}))),
        ))?;
        assert!(a.loading && !a.audio.active() && a.results.is_empty());
        a.receive(Message(
            Task::Browse,
            7,
            Ok(Response::Results(json!({"items":[{"id":21}]}))),
        ))?;
        assert_eq!(a.results[0]["id"], 21);
        assert_eq!(a.pending, 0);
        Ok(())
    }
    #[test]
    fn profile_compatibility_and_queue_operations() -> Result<()> {
        let dir = Fixture::new()?;
        let mut a = dir.app()?;
        a.queue = (0..650).map(|id| json!({"id":id,"title":"Test"})).collect();
        a.original = (0..650).collect();
        a.index = 280;
        a.queue_action("shuffle", false)?;
        assert_eq!(a.current()["id"], 280);
        a.queue_action("shuffle", false)?;
        assert_eq!(a.queue[649]["id"], 649);
        a.position = 11235;
        a.save_state()?;
        a.save_settings()?;
        let b = dir.app()?;
        assert_eq!(b.current()["id"], 280);
        assert_eq!(b.settings["extra"], "preserve");
        assert_eq!(b.position, 11235);
        assert!(b.queue.len() <= 600);
        Ok(())
    }
    #[test]
    fn draw_all_pages_and_check_controls_at_two_widths() -> Result<()> {
        let dir = Fixture::new()?;
        let mut app = dir.app()?;
        app.queue = vec![
            json!({"title":"Длинное название трека ".repeat(20),"artist":"Артист","duration":180000,"id":1}),
        ];
        app.cover = paint::Image::cover(include_bytes!("../../assets/icon.png"));
        assert!(app.cover.is_some());
        for page in [
            Page::Now,
            Page::Files,
            Page::Search,
            Page::Import,
            Page::Library,
            Page::Settings,
            Page::Eq,
            Page::List,
            Page::Lyrics,
        ] {
            app.page = page;
            for (w, h) in [(720, 630), (1220, 780)] {
                let mut hits = vec![];
                paint::snapshot(&dir.0.join("screen.png"), w, h, |c| {
                    hits = ui::draw(&app, c, w as f64, h as f64, None)
                })?;
                for action in [
                    Action::Seek,
                    Action::Toggle,
                    Action::Volume,
                    Action::Page(Page::Settings),
                ] {
                    let (b, _) = hits.iter().find(|(_, a)| *a == action).unwrap();
                    let (x, y) = b.center();
                    assert!(x > 0. && y > 0. && x < w as f64 && y < h as f64);
                    assert_eq!(
                        hits.iter().rev().find(|(b, _)| b.contains(x, y)).unwrap().1,
                        action
                    );
                }
            }
        }
        Ok(())
    }
    #[test]
    fn folder_scan_keeps_first_track_in_queue() -> Result<()> {
        let _guard = audio::PIPELINE_TEST.lock().unwrap();
        let dir = Fixture::new()?;
        let mut a = dir.app()?;
        let path = dir.0.join("01. Sonora - Тест #1.wav");
        fs::write(&path,b"RIFF\x24\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x80\x3e\0\0\x02\0\x10\0data\0\0\0\0")?;
        a.scan(vec![dir.0.clone()], true)?;
        let msg = a.rx.recv_timeout(Duration::from_secs(3))?;
        a.receive(msg)?;
        assert_eq!(a.current()["artist"], "Sonora");
        assert_eq!(a.current()["title"], "Тест #1");
        assert!(local_url(&path)?.contains("%23"));
        assert_eq!(list(&dir.app()?.library["files"]).len(), 1);
        Ok(())
    }
}
