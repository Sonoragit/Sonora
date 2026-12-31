use super::Page as P;
use super::*;
use window::Window;
use Action::*;

impl App {
    fn like(&mut self, track: V) -> Result<()> {
        if track["id"].is_null() {
            return Err("Сначала выберите трек".into());
        }
        let liked = self.library["liked"]
            .as_array_mut()
            .ok_or("Ошибка библиотеки")?;
        if let Some(i) = liked.iter().position(|t| t["id"] == track["id"]) {
            liked.remove(i);
        } else {
            liked.insert(0, track)
        }
        self.save_library()
    }
    fn create_playlist(&mut self, name: String, tracks: Vec<V>) -> Result<()> {
        let local = self.library["local"]
            .as_array_mut()
            .ok_or("Ошибка библиотеки")?;
        if let Some(p) = local.iter_mut().find(|p| s(&p["title"]) == name) {
            let rows = p["tracks"].as_array_mut().ok_or("Ошибка плейлиста")?;
            for track in tracks {
                if !rows.iter().any(|t| t["id"] == track["id"]) {
                    rows.push(track)
                }
            }
        } else {
            local.insert(
                0,
                json!({"id":format!("l{}",now()),"title":name,"tracks":tracks,"created":now()}),
            );
        }
        self.save_library()?;
        self.note("Плейлист сохранён");
        Ok(())
    }
    fn toggle(&mut self) -> Result<()> {
        if self.loading {
            self.generation += 1;
            self.lyrics_pending = false;
            self.loading = false
        } else if self.audio.active() {
            self.audio.play(!self.audio.playing)?;
            self.presence()
        } else if !self.queue.is_empty() {
            self.load(0, self.position)?
        } else {
            self.page(P::Search)
        }
        Ok(())
    }
    fn setting(&mut self, k: &str) -> Result<()> {
        let item = &mut self.settings[k];
        let choices: &[&str] = match k {
            "theme" => &["warm", "dark", "amoled", "light"],
            "quality" => &["auto", "aac", "mp3"],
            "density" => &["normal", "compact"],
            _ => &[],
        };
        *item = if choices.is_empty() {
            json!(*item != true)
        } else {
            let idx = choices.iter().position(|v| *item == *v).unwrap_or_default();
            json!(choices[(idx + 1) % choices.len()])
        };
        if k == "eqOn" {
            self.audio.equalizer(&self.settings)?
        }
        if k == "discordRpc" {
            self.presence()
        }
        self.save_settings()
    }
    fn volume(&mut self, v: f64) -> Result<()> {
        let v = v.clamp(0., 1.);
        self.muted = false;
        self.settings["volume"] = json!(v);
        self.audio.volume(v);
        self.save_settings()
    }
    pub(super) fn key(&mut self, code: u32, w: &Window) -> Result<()> {
        match code {
            32 | 0x1008ff14 => self.toggle(),
            0xff51 | 0xff53 => {
                let step = num(&self.settings["seekStep"]).min(300) * 1000;
                self.seek(if code == 0xff51 {
                    self.position.saturating_sub(step)
                } else {
                    self.position.saturating_add(step).min(self.duration)
                })
            }
            0xff52 | 0xff54 => {
                let step = num(&self.settings["volumeStep"]) as f64 / 100.;
                self.volume(
                    self.settings["volume"].as_f64().unwrap_or(0.8)
                        + if code == 0xff52 { step } else { -step },
                )
            }
            0xff1b => self.action(if self.mini { Mini } else { Page(P::Now) }, 0., w),
            0x1008ff16 => self.queue_action("prev", false),
            0x1008ff17 => self.queue_action("next", false),
            0xff0d if matches!(self.page, P::Search | P::Import) => self.action(Prompt, 0., w),
            _ => Ok(()),
        }
    }
    pub(super) fn action(&mut self, action: Action, fraction: f64, w: &Window) -> Result<()> {
        match action {
            Page(page) => {
                if matches!(page, P::Import | P::Search) && self.page != page {
                    self.results.clear();
                    self.query.clear();
                    self.browse += 1
                }
                self.page(page);
                if page == P::Lyrics {
                    self.request_lyrics()?
                }
            }
            Provider => {
                self.vk = !self.vk;
                self.results.clear();
                self.query.clear();
                self.offset = 0;
                self.browse += 1;
            }
            Line(i) => self.seek(num(&self.lyrics["synced"][i]["t"]))?,
            Prompt => {
                let title = if self.vk {
                    if self.page == P::Search {
                        "Поиск ВКонтакте"
                    } else {
                        "Ссылка ВКонтакте"
                    }
                } else if self.page == P::Search {
                    "Поиск SoundCloud"
                } else {
                    "Ссылка на трек, плейлист или профиль SoundCloud"
                };
                if let Some(input) = w.prompt(title, &self.query, false) {
                    self.search(input, false)?
                }
            }
            More => self.search(self.query.clone(), true)?,
            AddFiles(folder) => {
                let paths = w.files(folder);
                if !paths.is_empty() {
                    self.scan(paths, false)?
                }
            }
            Choose(i) => self.choose(i)?,
            Like(i) => {
                if let Some(row) = self.rows().get(i) {
                    self.like(row.clone())?
                }
            }
            LikeCurrent => self.like(self.current().clone())?,
            Playlist(i) => {
                let Some(p) = self.playlists().nth(i).cloned() else {
                    return Ok(());
                };
                self.browse += 1;
                self.heading = s(&p["title"]).into();
                self.results = list(&p["tracks"]).to_vec();
                self.page(P::List);
            }
            SaveList | NewPlaylist | AddCurrent => {
                if action == AddCurrent && self.current().is_null() {
                    return Err("Выберите трек".into());
                }
                let title = if action == NewPlaylist {
                    "Новый плейлист"
                } else {
                    "Название нового или существующего плейлиста"
                };
                if let Some(name) = w.prompt(
                    title,
                    if action == SaveList {
                        &self.heading
                    } else {
                        ""
                    },
                    false,
                ) {
                    let tracks = match action {
                        SaveList => self.results.clone(),
                        AddCurrent => vec![self.current().clone()],
                        _ => vec![],
                    };
                    self.create_playlist(name, tracks)?;
                }
            }
            Append(i) => {
                if let Some(track) = self.rows().get(i).cloned() {
                    self.original
                        .push(self.original.iter().copied().max().map_or(0, |i| i + 1));
                    self.queue.push(track);
                    self.dirty = true;
                    if self.queue.len() == 1 {
                        self.index = 0;
                        self.source = "Очередь".into();
                        self.load(0, 0)?
                    }
                    self.note("Добавлено в очередь");
                }
            }
            Queue(id) => self.queue_action(id, false)?,
            Toggle => self.toggle()?,
            Volume => self.volume(fraction)?,
            Seek => self.seek((fraction * self.duration as f64) as u64)?,
            Mute => {
                self.muted = !self.muted;
                self.audio.volume(if self.muted {
                    0.
                } else {
                    self.settings["volume"].as_f64().unwrap_or(0.8)
                })
            }
            Key => {
                if let Some(id) = w.prompt("SoundCloud client_id", "", true) {
                    self.net.set_id(id.clone());
                    self.settings["client_id"] = json!(id);
                    self.save_settings()?;
                }
            }
            Setting(k) => self.setting(k)?,
            Band(i) => {
                self.settings["eq"][i] = json!((fraction * 48.).round() / 2. - 12.);
                self.settings["eqOn"] = json!(true);
                self.audio.equalizer(&self.settings)?;
                self.save_settings()?;
            }
            Mini => {
                self.mini = !self.mini;
                w.resize(self.mini, self.settings["miniOnTop"] == true)
            }
            Collapse => self.setting("sidebarCollapsed")?,
            OpenUrl => w.open_url(s(&self.current()["url"]))?,
            Minimize => w.minimize(),
            Maximize => w.maximize(),
            Close | Drag => {}
        }
        Ok(())
    }
}
