//! GTK 3 host. All widget pointers stay on the main thread. Callbacks enqueue
//! actions so a nested modal dialog cannot invalidate a borrowed app state.
use super::*;
use paint::{Ptr, Rect};
use std::cell::{Cell, RefCell};
use std::ffi::{c_char, CStr, CString};
use std::ptr::{null, null_mut};
use Action::*;
type Str = *const c_char;
#[repr(C)]
struct Link {
    data: Ptr,
    next: *mut Link,
}
#[link(name = "gtk-3")]
extern "C" {
    fn gtk_init_check(argc: Ptr, argv: Ptr) -> i32;
    fn gtk_window_new(kind: i32) -> Ptr;
    fn gtk_window_set_title(win: Ptr, title: Str);
    fn gtk_window_set_decorated(win: Ptr, v: i32);
    fn gtk_window_set_keep_above(win: Ptr, v: i32);
    fn gtk_window_resize(win: Ptr, w: i32, h: i32);
    fn gtk_window_set_icon(w: Ptr, img: Ptr);
    fn gtk_status_icon_new_from_pixbuf(img: Ptr) -> Ptr;
    fn gtk_status_icon_is_embedded(icon: Ptr) -> i32;
    fn gtk_status_icon_set_visible(icon: Ptr, visible: i32);
    fn gtk_widget_hide(w: Ptr);
    fn gtk_window_present(w: Ptr);
    fn gtk_window_iconify(win: Ptr);
    fn gtk_window_maximize(win: Ptr);
    fn gtk_window_is_maximized(win: Ptr) -> i32;
    fn gtk_window_unmaximize(win: Ptr);
    fn gtk_window_begin_move_drag(win: Ptr, button: i32, x: i32, y: i32, time: u32);
    fn gtk_window_begin_resize_drag(win: Ptr, edge: i32, button: i32, x: i32, y: i32, time: u32);
    fn gtk_widget_set_size_request(widget: Ptr, w: i32, h: i32);
    fn gtk_widget_get_allocated_width(w: Ptr) -> i32;
    fn gtk_widget_get_allocated_height(w: Ptr) -> i32;
    fn gtk_widget_queue_draw(w: Ptr);
    fn gtk_widget_queue_draw_area(w: Ptr, x: i32, y: i32, width: i32, height: i32);
    fn gtk_widget_add_events(widget: Ptr, flags: i32);
    fn gtk_widget_show_all(widget: Ptr);
    fn gtk_widget_destroy(w: Ptr);
    fn gtk_drawing_area_new() -> Ptr;
    fn gtk_container_add(parent: Ptr, child: Ptr);
    fn gtk_main_iteration_do(block: i32) -> i32;
    fn gtk_dialog_new_with_buttons(title: Str, parent: Ptr, flags: i32, button: Str, ...) -> Ptr;
    fn gtk_dialog_get_content_area(dialog: Ptr) -> Ptr;
    fn gtk_dialog_set_default_response(dialog: Ptr, id: i32);
    fn gtk_dialog_run(dialog: Ptr) -> i32;
    fn gtk_entry_new() -> Ptr;
    fn gtk_entry_set_text(w: Ptr, text: Str);
    fn gtk_entry_set_visibility(w: Ptr, v: i32);
    fn gtk_entry_set_activates_default(w: Ptr, v: i32);
    fn gtk_entry_get_text(w: Ptr) -> Str;
    fn gtk_file_chooser_dialog_new(title: Str, parent: Ptr, action: i32, button: Str, ...) -> Ptr;
    fn gtk_file_chooser_set_select_multiple(w: Ptr, v: i32);
    fn gtk_file_chooser_get_filenames(w: Ptr) -> *mut Link;
    fn gtk_show_uri_on_window(win: Ptr, url: Str, time: u32, err: Ptr) -> i32;
}
#[link(name = "gdk-3")]
extern "C" {
    fn gdk_event_get_coords(e: Ptr, x: *mut f64, y: *mut f64) -> i32;
    fn gdk_event_get_root_coords(e: Ptr, x: *mut f64, y: *mut f64) -> i32;
    fn gdk_event_get_time(e: Ptr) -> u32;
    fn gdk_event_get_state(e: Ptr, state: *mut u32) -> i32;
    fn gdk_event_get_keyval(e: Ptr, key: *mut u32) -> i32;
    fn gdk_event_get_button(e: Ptr, key: *mut u32) -> i32;
    fn gdk_event_get_scroll_direction(e: Ptr, dir: *mut i32) -> i32;
}
#[link(name = "gobject-2.0")]
extern "C" {
    fn g_object_unref(object: Ptr);
    fn g_signal_connect_data(
        o: Ptr,
        s: Str,
        cb: *const std::ffi::c_void,
        data: Ptr,
        destroy: Ptr,
        flags: u32,
    ) -> std::ffi::c_ulong;
}
#[link(name = "glib-2.0")]
extern "C" {
    fn g_free(p: Ptr);
    fn g_slist_free(p: *mut Link);
    fn g_timeout_add(interval: u32, callback: extern "C" fn(Ptr) -> i32, data: Ptr) -> u32;
    fn g_source_remove(id: u32) -> i32;
}

pub(super) struct Window(Ptr);
impl Window {
    pub fn minimize(&self) {
        unsafe { gtk_window_iconify(self.0) }
    }
    pub fn maximize(&self) {
        unsafe {
            if gtk_window_is_maximized(self.0) != 0 {
                gtk_window_unmaximize(self.0)
            } else {
                gtk_window_maximize(self.0)
            }
        }
    }
    pub fn resize(&self, mini: bool, above: bool) {
        unsafe {
            gtk_window_set_keep_above(self.0, (mini && above) as i32);
            gtk_window_unmaximize(self.0);
            gtk_widget_set_size_request(self.0, 720, if mini { 120 } else { 630 });
            if mini {
                gtk_window_resize(self.0, 740, 120)
            } else {
                gtk_window_resize(self.0, 1220, 780)
            }
        }
    }
    pub fn open_url(&self, raw: &str) -> Result<()> {
        let url = reqwest::Url::parse(raw)?;
        if url.scheme() != "https" {
            return Err("Ожидается HTTPS".into());
        }
        let link = CString::new(url.as_str())?;
        if unsafe { gtk_show_uri_on_window(self.0, link.as_ptr(), 0, null_mut()) } == 0 {
            return Err("Не удалось открыть ссылку".into());
        }
        Ok(())
    }
    pub fn prompt(&self, title: &str, value: &str, secret: bool) -> Option<String> {
        let title = CString::new(title).ok()?;
        let initial = CString::new(value).ok()?;
        unsafe {
            let d = gtk_dialog_new_with_buttons(
                title.as_ptr(),
                self.0,
                1,
                c"Отмена".as_ptr(),
                -6i32,
                c"ОК".as_ptr(),
                -5i32,
                null::<c_char>(),
            );
            let field = gtk_entry_new();
            gtk_entry_set_visibility(field, (!secret) as i32);
            gtk_entry_set_text(field, initial.as_ptr());
            gtk_widget_set_size_request(field, 440, 44);
            gtk_entry_set_activates_default(field, 1);
            gtk_dialog_set_default_response(d, -5);
            gtk_container_add(gtk_dialog_get_content_area(d), field);
            gtk_widget_show_all(d);
            let result = (gtk_dialog_run(d) == -5).then(|| {
                CStr::from_ptr(gtk_entry_get_text(field))
                    .to_string_lossy()
                    .trim()
                    .to_owned()
            });
            gtk_widget_destroy(d);
            result.filter(|s| !s.is_empty())
        }
    }
    pub fn files(&self, folder: bool) -> Vec<PathBuf> {
        let mut files = vec![];
        unsafe {
            let d = gtk_file_chooser_dialog_new(
                c"Мои файлы".as_ptr(),
                self.0,
                if folder { 2 } else { 0 },
                c"Отмена".as_ptr(),
                -6i32,
                c"Добавить".as_ptr(),
                -3i32,
                null::<c_char>(),
            );
            gtk_file_chooser_set_select_multiple(d, 1);
            if gtk_dialog_run(d) == -3 {
                let first = gtk_file_chooser_get_filenames(d);
                let mut p = first;
                while !p.is_null() {
                    let name = (*p).data;
                    if let Ok(path) = CStr::from_ptr(name.cast()).to_str() {
                        files.push(PathBuf::from(path))
                    }
                    g_free(name);
                    p = (*p).next;
                }
                g_slist_free(first);
            }
            gtk_widget_destroy(d);
        }
        files
    }
}
enum Input {
    Action(Action, f64),
    Key(u32),
    Scroll(i32),
}
struct View {
    app: App,
    icons: paint::Icons,
    hits: Vec<(Rect, Action)>,
    pointer: Option<(f64, f64)>,
}
thread_local! {
    static VIEW:RefCell<Option<View>>=const{RefCell::new(None)};
    static INPUT:RefCell<Vec<Input>>=const{RefCell::new(vec![])};
    static TICK:Cell<bool>=const{Cell::new(false)};
    static HIDE:Cell<bool>=const{Cell::new(false)};
    static STOP:Cell<bool>=const{Cell::new(false)};
}
extern "C" fn draw(area: Ptr, cr: Ptr, _: Ptr) -> i32 {
    VIEW.with(|cell| {
        let Ok(mut borrow) = cell.try_borrow_mut() else {
            return;
        };
        if let Some(view) = borrow.as_mut() {
            unsafe {
                let mut c = paint::Canvas::new(cr, &mut view.icons);
                view.hits = ui::draw(
                    &view.app,
                    &mut c,
                    gtk_widget_get_allocated_width(area) as f64,
                    gtk_widget_get_allocated_height(area) as f64,
                    view.pointer,
                )
            }
        }
    });
    1
}
fn enqueue(input: Input) {
    INPUT.with(|q| q.borrow_mut().push(input))
}
extern "C" fn restore(_: Ptr, win: Ptr) {
    unsafe {
        gtk_widget_show_all(win);
        gtk_window_present(win)
    }
}
extern "C" fn close(_: Ptr, _: Ptr, _: Ptr) -> i32 {
    HIDE.set(true);
    1
}
extern "C" fn key(_: Ptr, e: Ptr, _: Ptr) -> i32 {
    let mut code = 0;
    unsafe {
        gdk_event_get_keyval(e, &mut code);
    }
    let mut state = 0;
    unsafe {
        gdk_event_get_state(e, &mut state);
    }
    if state & 4 != 0 && code == 113 {
        STOP.set(true)
    } else {
        enqueue(Input::Key(code))
    }
    1
}
extern "C" fn scroll(_: Ptr, e: Ptr, _: Ptr) -> i32 {
    let mut dir = 0;
    if unsafe { gdk_event_get_scroll_direction(e, &mut dir) } != 0 {
        enqueue(Input::Scroll(if dir == 0 { -3 } else { 3 }))
    }
    1
}
extern "C" fn motion(area: Ptr, e: Ptr, _: Ptr) -> i32 {
    let (mut x, mut y) = (0., 0.);
    unsafe {
        gdk_event_get_coords(e, &mut x, &mut y);
    }
    VIEW.with(|cell| {
        let Ok(mut borrow) = cell.try_borrow_mut() else {
            return;
        };
        if let Some(view) = borrow.as_mut() {
            let changed = view.hits.iter().any(|(b, _)| {
                b.contains(x, y) != view.pointer.is_some_and(|(a, b_y)| b.contains(a, b_y))
            });
            view.pointer = Some((x, y));
            if changed {
                unsafe { gtk_widget_queue_draw(area) }
            }
        }
    });
    1
}
extern "C" fn click(area: Ptr, e: Ptr, win: Ptr) -> i32 {
    let (mut x, mut y, mut rx, mut ry, mut button) = (0., 0., 0., 0., 0);
    unsafe {
        gdk_event_get_button(e, &mut button);
        if button != 1 {
            return 0;
        }
        gdk_event_get_coords(e, &mut x, &mut y);
        gdk_event_get_root_coords(e, &mut rx, &mut ry);
        if x > gtk_widget_get_allocated_width(area) as f64 - 18.
            && y > gtk_widget_get_allocated_height(area) as f64 - 18.
        {
            gtk_window_begin_resize_drag(win, 7, 1, rx as i32, ry as i32, gdk_event_get_time(e));
            return 1;
        }
    }
    let hit = VIEW.with(|cell| {
        cell.try_borrow()
            .ok()?
            .as_ref()?
            .hits
            .iter()
            .rev()
            .find(|(b, _)| b.contains(x, y))
            .copied()
    });
    if let Some((b, action)) = hit {
        match action {
            Close => HIDE.set(true),
            Drag => unsafe {
                gtk_window_begin_move_drag(win, 1, rx as i32, ry as i32, gdk_event_get_time(e))
            },
            _ => enqueue(Input::Action(action, ((x - b.0) / b.2).clamp(0., 1.))),
        }
    }
    1
}
extern "C" fn wake(_: Ptr) -> i32 {
    TICK.set(true);
    1
}
pub(super) fn initialize() -> Result<()> {
    unsafe {
        if gtk_init_check(null_mut(), null_mut()) == 0 {
            return Err("Не удалось подключиться к Wayland или X11".into());
        }
        Ok(())
    }
}
pub(super) fn run(app: App) -> Result<()> {
    unsafe {
        let win = Window(gtk_window_new(0));
        let icon = paint::Image::cover(include_bytes!("../../assets/icon.png"));
        let mut tray = null_mut();
        if let Some(img) = icon {
            gtk_window_set_icon(win.0, img.pixbuf());
            if app.settings["closeToTray"] == true {
                tray = gtk_status_icon_new_from_pixbuf(img.pixbuf());
                g_signal_connect_data(
                    tray,
                    c"activate".as_ptr(),
                    restore as *const _,
                    win.0,
                    null_mut(),
                    0,
                );
            }
        }
        gtk_window_set_title(win.0, c"Sonora".as_ptr());
        gtk_window_set_decorated(win.0, 0);
        win.resize(false, false);
        let area = gtk_drawing_area_new();
        gtk_container_add(win.0, area);
        gtk_widget_add_events(area, (1 << 2) | (1 << 8) | (1 << 21));
        for (widget, event, handler) in [
            (area, c"draw", draw as extern "C" fn(Ptr, Ptr, Ptr) -> i32),
            (area, c"button-press-event", click),
            (area, c"scroll-event", scroll),
            (area, c"motion-notify-event", motion),
            (win.0, c"key-press-event", key),
            (win.0, c"delete-event", close),
        ] {
            g_signal_connect_data(
                widget,
                event.as_ptr(),
                handler as *const _,
                win.0,
                null_mut(),
                0,
            );
        }
        VIEW.replace(Some(View {
            app,
            icons: paint::Icons::default(),
            hits: vec![],
            pointer: None,
        }));
        gtk_widget_show_all(win.0);
        let mut timer = 0;
        let mut interval = 0;
        while !STOP.get() {
            if HIDE.replace(false) {
                if tray.is_null() || gtk_status_icon_is_embedded(tray) == 0 {
                    break;
                }
                gtk_widget_hide(win.0);
            }
            let next = VIEW.with_borrow_mut(|view| {
                let state = view.as_mut().unwrap();
                let a = &mut state.app;
                let inputs = INPUT.take();
                let changed = !inputs.is_empty();
                for input in inputs {
                    let result = match input {
                        Input::Action(action, fraction) => a.action(action, fraction, &win),
                        Input::Key(k) => a.key(k, &win),
                        Input::Scroll(by) => {
                            let len = if a.page == super::Page::Lyrics {
                                s(&a.lyrics["plain"]).lines().count()
                            } else {
                                a.rows().len()
                            };
                            a.offset = a
                                .offset
                                .saturating_add_signed(by as isize)
                                .min(len.saturating_sub(1));
                            Ok(())
                        }
                    };
                    if let Err(e) = result {
                        a.note(e)
                    }
                }
                // GTK also dispatches frames and pointer events through this loop.
                // Query the pipeline only on timer ticks, never once per draw.
                if TICK.replace(false) {
                    let before = (a.position, a.duration);
                    if a.tick() || changed {
                        gtk_widget_queue_draw(area)
                    } else if before != (a.position, a.duration) {
                        if a.page == super::Page::Lyrics {
                            gtk_widget_queue_draw(area)
                        } else if let Some((b, _)) = state.hits.iter().find(|(_, act)| *act == Seek)
                        {
                            gtk_widget_queue_draw_area(
                                area,
                                b.0 as i32 - 1,
                                b.1 as i32 - 1,
                                b.2 as i32 + 3,
                                41,
                            );
                        }
                    }
                } else if changed {
                    gtk_widget_queue_draw(area)
                }
                if a.pending > 0 {
                    100
                } else if a.audio.playing {
                    if a.settings["eco"] == true {
                        500
                    } else {
                        250
                    }
                } else if !a.notice.is_empty() || a.dirty {
                    1000
                } else {
                    0
                }
            });
            if next != interval {
                if timer != 0 {
                    g_source_remove(timer);
                }
                timer = if next == 0 {
                    0
                } else {
                    g_timeout_add(next, wake, null_mut())
                };
                interval = next;
            }
            gtk_main_iteration_do(1);
        }
        if timer != 0 {
            g_source_remove(timer);
        }
        let mut a = VIEW.take().unwrap().app;
        if !tray.is_null() {
            gtk_status_icon_set_visible(tray, 0);
            g_object_unref(tray);
        }
        gtk_widget_destroy(win.0);
        if let Some(d) = a.discord.take() {
            let _ = d.handle("discordStop", V::Null);
        }
        a.save_state()
    }
}

#[test]
#[ignore = "requires a Wayland/X11 display or xvfb-run"]
fn gtk_smoke() -> Result<()> {
    extern "C" fn finish(_: Ptr) -> i32 {
        STOP.set(true);
        0
    }
    initialize()?;
    let dir = env::temp_dir().join(format!("sonora-window-{}-{}", std::process::id(), now()));
    fs::create_dir(&dir)?;
    let mut app = App::new(dir.clone(), true)?;
    app.settings["closeToTray"] = json!(false);
    unsafe {
        g_timeout_add(600, finish, null_mut());
    }
    let result = run(app);
    fs::remove_dir_all(dir)?;
    result
}
