use super::Page as P;
use super::*;
use paint::{Canvas, Color, Rect, GRADIENT};
use Action::*;
type Hits = Vec<(Rect, Action)>;
struct Frame<'a, 'b> {
    c: &'a mut Canvas<'b>,
    hits: Hits,
    pointer: Option<(f64, f64)>,
    bg: Color,
    fg: Color,
    muted: Color,
    accent: Color,
    primary: Color,
}
fn time(ms: u64) -> String {
    format!("{}:{:02}", ms / 60000, ms / 1000 % 60)
}
impl Frame<'_, '_> {
    fn button(&mut self, b: Rect, r: f64, action: Action) {
        self.hits.push((b, action));
        if self.pointer.is_some_and(|(x, y)| b.contains(x, y)) {
            self.c.rect(b, r, self.fg, 0.07);
        }
    }
    fn icon(&mut self, b: Rect, name: &'static str, size: i32, color: Color, a: Action) {
        self.button(b, 12., a);
        self.c.icon(name, b, size, color)
    }
    fn pill(&mut self, b: Rect, t: &str, a: Action) {
        self.c.rect(b, 11., self.fg, 0.065);
        self.button(b, 11., a);
        self.c.text(t, b, 13., 600, self.fg, 1)
    }
    fn bar(&mut self, b: Rect, p: f64, a: Action) {
        let Rect(x, y, w, h) = b;
        self.hits.push((Rect(x, y - 8., w, h + 16.), a));
        self.c.rect(b, 4., self.fg, 0.14);
        self.c
            .rect(Rect(x, y, w * p.clamp(0., 1.), h), 4., self.accent, 1.);
    }
    fn top(&mut self, w: f64) {
        self.hits.push((Rect(0., 0., w, 38.), Drag));
        thread_local! {static LOGO:Option<paint::Image>=paint::Image::cover(include_bytes!("../../assets/icon.png")).and_then(|img|img.small(36));}
        LOGO.with(|logo| {
            if let Some(img) = logo {
                self.c.image(img, Rect(14., 10., 18., 18.), 4., 1.)
            }
        });
        self.c
            .text("Sonora", Rect(42., 0., 130., 38.), 13., 700, self.fg, 0);
        self.icon(Rect(w - 180., 0., 45., 38.), "mini", 16, self.muted, Mini);
        for (i, t, a) in [(3., "−", Minimize), (2., "□", Maximize), (1., "×", Close)] {
            let b = Rect(w - 45. * i, 0., 45., 38.);
            self.button(b, 0., a);
            self.c.text(t, b, 18., 400, self.muted, 1)
        }
    }
    fn side(&mut self, app: &App, side: f64, h: f64) {
        let collapsed = side < 100.;
        for (i, (id, name, page)) in [
            ("now", "Сейчас играет", P::Now),
            ("search", "Поиск", P::Search),
            ("import", "Импорт", P::Import),
            ("files", "Мои файлы", P::Files),
            ("library", "Библиотека", P::Library),
            ("settings", "Настройки", P::Settings),
        ]
        .into_iter()
        .enumerate()
        {
            let y = 44. + i as f64 * 47.;
            let b = Rect(12., y, side - 24., 43.);
            let active = app.page == page;
            if active {
                self.c.rect(b, 12., self.accent, 0.16)
            }
            self.button(b, 12., Page(page));
            self.c.icon(
                id,
                Rect(12., y, 48., 43.),
                20,
                if active { self.accent } else { self.muted },
            );
            if !collapsed {
                self.c.text(
                    name,
                    Rect(60., y, side - 76., 43.),
                    14.,
                    600,
                    if active { self.fg } else { self.muted },
                    0,
                )
            }
        }
        if !collapsed {
            self.c.text(
                "ПЛЕЙЛИСТЫ",
                Rect(26., 346., side - 76., 28.),
                11.,
                700,
                self.muted,
                0,
            );
            self.icon(
                Rect(side - 49., 342., 34., 34.),
                "plus",
                17,
                self.muted,
                NewPlaylist,
            );
            for (i, p) in app.playlists().enumerate() {
                let y = 385. + i as f64 * 40.;
                if y + 40. > h - 55. {
                    break;
                }
                let b = Rect(14., y, side - 28., 38.);
                self.button(b, 10., Playlist(i));
                self.c.text(
                    s(&p["title"]),
                    Rect(27., y, side - 59., 38.),
                    13.,
                    500,
                    self.fg,
                    0,
                );
            }
        }
        self.icon(
            Rect(18., h - 51., 36., 36.),
            if collapsed { "more" } else { "collapse" },
            18,
            self.muted,
            Collapse,
        );
    }
    fn controls(&mut self, a: &App, b: Rect, small: bool) {
        let (x, y) = b.center();
        let k = if small { 38. } else { (b.2 / 5.4).min(62.) };
        let d = if small { 36. } else { 54. };
        let play = Rect(x - d / 2., y - d / 2., d, d);
        self.c.rect(play, d / 2., self.primary, 1.);
        self.icon(
            play,
            if a.audio.playing || a.loading {
                "pause"
            } else {
                "toggle"
            },
            if small { 18 } else { 24 },
            0xffffff,
            Toggle,
        );
        for (i, id, active) in [
            (-2., "repeat", a.repeat != "off"),
            (-1., "prev", false),
            (1., "next", false),
            (2., "shuffle", a.shuffle),
        ] {
            self.icon(
                Rect(x + i * k - 18., y - 18., 36., 36.),
                id,
                if small { 17 } else { 22 },
                if active { self.accent } else { self.fg },
                Queue(id),
            );
        }
        if a.repeat == "one" {
            self.c.text(
                "1",
                Rect(x - 2. * k + 8., y - 19., 12., 13.),
                10.,
                700,
                self.accent,
                1,
            )
        }
    }
    fn volume(&mut self, a: &App, Rect(x, y, w, h): Rect) {
        self.icon(
            Rect(x, y, 36., h),
            if a.muted { "unmute" } else { "mute" },
            20,
            self.muted,
            Mute,
        );
        let v = if a.muted {
            0.
        } else {
            a.settings["volume"].as_f64().unwrap_or(0.8)
        };
        self.bar(Rect(x + 44., y + h / 2. - 2., w - 92., 4.), v, Volume);
        self.c.text(
            &format!("{:.0}", v * 100.),
            Rect(x + w - 42., y, 38., h),
            12.,
            600,
            self.muted,
            1,
        );
    }
    fn strip(&mut self, a: &App, Rect(x, y, w, h): Rect) {
        self.c.rect(Rect(x, y, w, h), 16., self.fg, 0.055);
        let t = a.current();
        self.button(Rect(x, y, w / 3., h), 14., Page(P::Now));
        let area = Rect(x + 12., y + 10., h - 20., h - 20.);
        if let Some(img) = &a.cover {
            self.c.image(img, area, 9., 1.)
        } else {
            self.c.icon("note", area, 24, self.muted)
        }
        self.c.text(
            t["title"].as_str().unwrap_or("Ничего не играет"),
            Rect(x + h, y + 9., w / 2. - h - 104., 25.),
            14.,
            700,
            self.fg,
            0,
        );
        self.c.text(
            s(&t["artist"]),
            Rect(x + h, y + 32., w / 2. - h - 104., 24.),
            13.,
            400,
            self.muted,
            0,
        );
        self.controls(a, Rect(x, y, w, h - 10.), true);
        self.bar(
            Rect(x + w / 2. - 100., y + h - 10., 200., 4.),
            a.position as f64 / a.duration.max(1) as f64,
            Seek,
        );
        self.volume(a, Rect(x + w / 2. + 115., y, w / 2. - 130., h));
    }
    fn now(&mut self, a: &App, x: f64, w: f64, h: f64) -> f64 {
        let d = (w * 0.42).min(w - 370.).min(460.).min(h - 180.).max(210.);
        let y = 44.;
        let art = Rect(x, y, d, d);
        let radius = match s(&a.settings["coverStyle"]) {
            "circle" | "vinyl" => d / 2.,
            "square" => 6.,
            _ => 18.,
        };
        self.c.rect(art, radius, self.fg, 0.06);
        if let Some(img) = &a.cover {
            self.c.image(img, art, radius, 1.)
        } else {
            self.c.icon("note", art, 72, self.muted)
        }
        let t = a.current();
        if !t.is_null() {
            self.pill(
                Rect(x + d / 2. - 44., y + d - 54., 88., 34.),
                "Текст",
                Page(P::Lyrics),
            );
        }
        let liked = !t.is_null() && list(&a.library["liked"]).iter().any(|r| r["id"] == t["id"]);
        for (left, name, r, act) in [
            (x + 14., "plus", 13., AddCurrent),
            (x + d - 60., "heart", 23., LikeCurrent),
        ] {
            let b = Rect(left, y + d - 60., 46., 46.);
            self.c.rect(b, r, 0x0f0a0b, 0.78);
            self.icon(
                b,
                name,
                22,
                if name == "heart" && liked {
                    self.accent
                } else {
                    0xffffff
                },
                act,
            );
        }
        let left = x + d + 26.;
        let width = w - d - 26.;
        let pill = Rect(left + width / 2. - 92., y, 184., 36.);
        self.c.rect(pill, 18., self.fg, 0.065);
        self.c.text(
            if t.is_null() {
                "Очередь пуста"
            } else {
                &a.source
            },
            Rect(pill.0 + 10., y, 131., 36.),
            13.,
            600,
            self.fg,
            1,
        );
        let count = Rect(pill.0 + 144., y + 8., 31., 20.);
        self.c.rect(count, 10., self.primary, 1.);
        self.c
            .text(&a.queue.len().to_string(), count, 11., 700, 0xffffff, 1);
        let gap = ((d - 312.) / 2.).clamp(12., 47.);
        let top = y + 36. + gap;
        let size = (width / 10.).clamp(30., 48.);
        self.c.text(
            t["title"].as_str().unwrap_or("Ничего не играет"),
            Rect(left, top, width, 54.),
            size,
            800,
            if a.settings["gradAccent"] == true {
                GRADIENT
            } else {
                self.fg
            },
            1,
        );
        let artist = Rect(left, top + 55., width, 28.);
        self.c.text(
            t["artist"]
                .as_str()
                .unwrap_or("Найди трек во вкладке «Поиск»"),
            artist,
            17.,
            400,
            self.muted,
            1,
        );
        if t.is_null() {
            self.button(artist, 9., Page(P::Search))
        } else if !s(&t["url"]).is_empty() {
            self.button(artist, 9., OpenUrl)
        }
        let p = top + 102.;
        self.bar(
            Rect(left, p, width, 5.),
            a.position as f64 / a.duration.max(1) as f64,
            Seek,
        );
        for (val, side) in [(a.position, 0), (a.duration, 2)] {
            self.c.text(
                &time(val),
                Rect(left, p + 10., width, 18.),
                12.,
                500,
                self.muted,
                side,
            )
        }
        let card = Rect(left, p + 44., width, 86.);
        self.c.rect(card, 16., self.fg, 0.045);
        self.controls(a, card, false);
        let v = p + 140.;
        self.c.rect(Rect(left, v, width, 54.), 16., self.fg, 0.045);
        self.volume(a, Rect(left + 9., v, width - 105., 54.));
        self.icon(
            Rect(left + width - 91., v + 7., 40., 40.),
            "eq",
            19,
            self.fg,
            Page(P::Eq),
        );
        self.icon(
            Rect(left + width - 49., v + 7., 40., 40.),
            "mini",
            19,
            self.fg,
            Mini,
        );
        (v + 54.).max(y + d) + 24.
    }
    fn rows(&mut self, a: &App, Rect(x, y, w, h): Rect) {
        let rows = a.rows();
        let step = if a.settings["density"] == "compact" {
            42.
        } else {
            54.
        };
        let count = (h / step) as usize;
        let start = a.offset.min(rows.len().saturating_sub(count));
        for (i, t) in rows.iter().enumerate().skip(start).take(count) {
            let top = y + (i - start) as f64 * step;
            let b = Rect(x, top, w, step - 2.);
            let active = if a.page == P::Now {
                a.index == i
            } else {
                a.current()["id"] == t["id"]
            };
            if active {
                self.c.rect(b, 10., self.accent, 0.12)
            }
            self.button(b, 10., Choose(i));
            self.c.text(
                &(i + 1).to_string(),
                Rect(x + 4., top, 42., step),
                12.,
                500,
                self.muted,
                1,
            );
            self.c.text(
                s(&t["title"]),
                Rect(x + 54., top + step / 2. - 19., w - 208., 20.),
                14.,
                600,
                if active { self.accent } else { self.fg },
                0,
            );
            self.c.text(
                s(&t["artist"]),
                Rect(x + 54., top + step / 2., w - 208., 19.),
                12.,
                400,
                self.muted,
                0,
            );
            if a.page != P::Now {
                self.icon(
                    Rect(x + w - 144., top + step / 2. - 16., 32., 32.),
                    "plus",
                    16,
                    self.muted,
                    Append(i),
                )
            }
            let liked = list(&a.library["liked"]).iter().any(|r| r["id"] == t["id"]);
            self.icon(
                Rect(x + w - 108., top + step / 2. - 16., 32., 32.),
                "heart",
                17,
                if liked { self.accent } else { self.muted },
                Like(i),
            );
            self.c.text(
                &time(num(&t["duration"])),
                Rect(x + w - 74., top, 62., step),
                12.,
                400,
                self.muted,
                2,
            );
        }
        if rows.is_empty() {
            self.c.text(
                if a.page == P::Now {
                    "Очередь пуста"
                } else {
                    "Здесь пока нет треков"
                },
                Rect(x, y + 15., w, 34.),
                14.,
                400,
                self.muted,
                1,
            )
        }
    }
    fn lyrics(&mut self, a: &App, x: f64, w: f64, h: f64) {
        let synced = list(&a.lyrics["synced"]);
        let lines = (h - 210.).max(0.) as usize / 44;
        if !synced.is_empty() {
            let index = synced
                .partition_point(|v| num(&v["t"]) <= a.position)
                .saturating_sub(1);
            let start = index
                .saturating_sub(lines / 2)
                .min(synced.len().saturating_sub(lines));
            for (i, t) in synced.iter().enumerate().skip(start).take(lines) {
                let b = Rect(x, 105. + (i - start) as f64 * 44., w, 44.);
                self.button(b, 8., Line(i));
                self.c.text(
                    s(&t["l"]),
                    b,
                    if i == index { 24. } else { 19. },
                    600,
                    if i == index { self.accent } else { self.muted },
                    1,
                )
            }
        } else if !s(&a.lyrics["plain"]).is_empty() {
            for (i, line) in s(&a.lyrics["plain"])
                .lines()
                .skip(a.offset)
                .take(lines)
                .enumerate()
            {
                self.c.text(
                    line,
                    Rect(x, 105. + i as f64 * 44., w, 44.),
                    19.,
                    500,
                    self.fg,
                    1,
                )
            }
        } else {
            self.c.text(
                if a.lyrics_pending {
                    "Ищу текст…"
                } else {
                    "Текст не найден"
                },
                Rect(x, 170., w, 50.),
                18.,
                500,
                self.muted,
                1,
            )
        }
    }
    fn settings(&mut self, a: &App, x: f64, w: f64) {
        if a.page == P::Eq {
            self.pill(
                Rect(x, 112., 170., 36.),
                if a.settings["eqOn"] == true {
                    "Выключить"
                } else {
                    "Включить"
                },
                Setting("eqOn"),
            );
            for (i, label) in [
                "29 Гц",
                "59 Гц",
                "119 Гц",
                "237 Гц",
                "474 Гц",
                "947 Гц",
                "1,9 кГц",
                "3,8 кГц",
                "7,5 кГц",
                "15 кГц",
            ]
            .iter()
            .enumerate()
            {
                let y = 163. + i as f64 * 33.;
                let gain = a.settings["eq"][i].as_f64().unwrap_or_default();
                self.c
                    .text(label, Rect(x, y, 95., 30.), 14., 600, self.fg, 0);
                self.bar(
                    Rect(x + 104., y + 13., w - 200., 4.),
                    (gain + 12.) / 24.,
                    Band(i),
                );
                self.c.text(
                    &format!("{gain:+.1} дБ"),
                    Rect(x + w - 88., y, 88., 30.),
                    13.,
                    500,
                    self.muted,
                    2,
                );
            }
            return;
        }
        self.pill(Rect(x, 110., 210., 36.), "SoundCloud client_id", Key);
        self.pill(Rect(x + 225., 110., 170., 36.), "Эквалайзер", Page(P::Eq));
        for (i, (k, label)) in [
            ("theme", "Тема"),
            ("gradAccent", "Градиентный заголовок"),
            ("eco", "Экономия ресурсов"),
            ("resume", "Восстанавливать очередь"),
            ("skipPreviews", "Пропускать фрагменты"),
            ("discordRpc", "Discord Rich Presence"),
            ("density", "Плотность списка"),
            ("quality", "Формат SoundCloud"),
        ]
        .into_iter()
        .enumerate()
        {
            let y = 166. + i as f64 * 46.;
            self.c
                .text(label, Rect(x, y, w - 175., 38.), 15., 500, self.fg, 0);
            let value = &a.settings[k];
            self.pill(
                Rect(x + w - 150., y, 150., 36.),
                value.as_str().unwrap_or(if value == true {
                    "Вкл."
                } else {
                    "Выкл."
                }),
                Setting(k),
            );
        }
    }
}
pub(super) fn draw(app: &App, c: &mut Canvas, w: f64, h: f64, pointer: Option<(f64, f64)>) -> Hits {
    let (bg, fg, muted) = match s(&app.settings["theme"]) {
        "light" => (0xf5f0f0, 0x1d1516, 0x6f6365),
        "dark" => (0x111113, 0xf2f2f4, 0x94949c),
        "amoled" => (0, 0xffffff, 0x8d8d8d),
        _ => (0x160f10, 0xf7efef, 0xa39496),
    };
    let accent = s(&app.settings["accent"])
        .strip_prefix('#')
        .filter(|v| v.len() == 6)
        .and_then(|v| u32::from_str_radix(v, 16).ok())
        .unwrap_or(0xff4e80);
    c.gradient(&app.settings["gradColors"]);
    let mut f = Frame {
        c,
        hits: vec![],
        pointer,
        bg,
        fg,
        muted,
        accent,
        primary: if app.settings["gradAccent"] == true {
            GRADIENT
        } else {
            accent
        },
    };
    f.c.rect(Rect(0., 0., w, h), 0., f.bg, 1.);
    if !app.mini && app.settings["bgMode"] == "cover" && app.settings["eco"] != true {
        if let Some(img) = &app.backdrop {
            f.c.image(img, Rect(-w * 0.2, -h * 0.2, w * 1.4, h * 1.4), 0., 0.19)
        }
    }
    f.top(w);
    if app.mini {
        f.strip(app, Rect(8., 40., w - 16., 72.));
        return f.hits;
    }
    let side = if app.settings["sidebarCollapsed"] == true || w < 960. {
        72.
    } else {
        232.
    };
    f.side(app, side, h);
    let x = side + 14.;
    let width = w - x - 28.;
    if app.page == P::Now {
        let y = f.now(app, x, width, h);
        f.c.rect(Rect(x, y, width, h - y - 20.), 16., fg, 0.035);
        f.c.text("Очередь", Rect(x + 20., y + 9., 180., 36.), 16., 700, fg, 0);
        f.pill(
            Rect(x + width - 315., y + 10., 184., 32.),
            "Перемешать порядок",
            Queue("reshuffle"),
        );
        f.pill(
            Rect(x + width - 120., y + 10., 105., 32.),
            "Очистить",
            Queue("clear"),
        );
        f.rows(app, Rect(x + 10., y + 55., width - 20., h - y - 83.));
    } else {
        let title = match app.page {
            P::Search => "Поиск",
            P::Import => "Импорт",
            P::Files => "Мои файлы",
            P::Library => "Избранное",
            P::Settings => "Настройки",
            P::Eq => "Эквалайзер",
            P::Lyrics => "Текст песни",
            _ => &app.heading,
        };
        f.c.text(title, Rect(x, 47., width, 47.), 32., 800, fg, 0);
        f.strip(app, Rect(x, h - 90., width, 76.));
        match app.page {
            P::Lyrics => f.lyrics(app, x, width, h),
            P::Settings | P::Eq => f.settings(app, x, width),
            _ => {
                let mut top = 166.;
                if matches!(app.page, P::Search | P::Import) {
                    f.pill(
                        Rect(x + width - 165., 51., 165., 36.),
                        if app.vk {
                            "ВКонтакте  ⇄"
                        } else {
                            "SoundCloud  ⇄"
                        },
                        Provider,
                    );
                    let placeholder = if app.vk {
                        if app.page == P::Search {
                            "Поиск ВКонтакте"
                        } else {
                            "Ссылка ВКонтакте"
                        }
                    } else if app.page == P::Search {
                        "Поиск треков SoundCloud"
                    } else {
                        "Вставить ссылку SoundCloud"
                    };
                    f.pill(
                        Rect(x, 110., width - 235., 40.),
                        if app.query.is_empty() {
                            placeholder
                        } else {
                            &app.query
                        },
                        Prompt,
                    );
                    if !app.results.is_empty() {
                        f.pill(
                            Rect(x + width - 225., 110., 110., 40.),
                            "Сохранить",
                            SaveList,
                        );
                        if app.page == P::Search && !app.vk {
                            f.pill(Rect(x + width - 105., 110., 105., 40.), "Ещё", More)
                        }
                    }
                } else if app.page == P::Files {
                    f.pill(Rect(x, 110., 185., 40.), "Добавить файлы", AddFiles(false));
                    f.pill(
                        Rect(x + 196., 110., 184., 40.),
                        "Добавить папку",
                        AddFiles(true),
                    );
                } else if app.page == P::Library {
                    f.pill(Rect(x, 110., 178., 40.), "Новый плейлист", NewPlaylist)
                } else {
                    top = 104.
                }
                f.rows(app, Rect(x, top, width, h - 104. - top));
            }
        }
    }
    if !app.notice.is_empty() {
        let b = Rect(x + 10., h - 78., width - 20., 50.);
        f.c.rect(b, 12., 0x34282b, 1.);
        f.c.text(&app.notice, b, 14., 600, 0xffffff, 1)
    }
    f.hits
}
