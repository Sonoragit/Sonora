//! Audio-only playbin3. All element ownership and GObject calls live here.
//! The streaming threads never call back into the UI.
use super::*;
use std::ffi::{c_char, c_void, CString};
type Ptr = *mut c_void;
const END: *const c_char = std::ptr::null();
const NULL: i32 = 1;
const PAUSED: i32 = 3;
const PLAYING: i32 = 4;
const TIME: i32 = 3;
const MS: i64 = 1_000_000;
const EVENTS: u32 = 1 | 2 | 32; // EOS, ERROR, BUFFERING

#[link(
    name = "libgstreamer-1.0.so.0",
    kind = "dylib",
    modifiers = "+verbatim"
)]
extern "C" {
    fn gst_init_check(argc: Ptr, argv: Ptr, err: Ptr) -> i32;
    fn gst_element_factory_make(factory: *const c_char, name: *const c_char) -> Ptr;
    fn gst_object_ref_sink(p: Ptr) -> Ptr;
    fn gst_object_unref(p: Ptr);
    fn gst_element_set_state(element: Ptr, state: i32) -> i32;
    fn gst_element_get_bus(element: Ptr) -> Ptr;
    fn gst_bus_pop_filtered(bus: Ptr, mask: u32) -> Ptr;
    fn gst_message_has_name(msg: Ptr, name: *const c_char) -> i32;
    fn gst_message_parse_buffering(msg: Ptr, pct: *mut i32);
    fn gst_message_unref(msg: Ptr);
    fn gst_element_query_position(element: Ptr, format: i32, pos: *mut i64) -> i32;
    fn gst_element_query_duration(element: Ptr, format: i32, dur: *mut i64) -> i32;
    fn gst_element_seek_simple(element: Ptr, format: i32, flags: i32, pos: i64) -> i32;
}
#[link(name = "gobject-2.0")]
extern "C" {
    fn g_object_set(object: Ptr, key: *const c_char, ...);
}

pub struct Player {
    element: Ptr,
    bus: Ptr,
    eq: Ptr,
    active: bool,
    buffering: bool,
    pub playing: bool,
}
impl Player {
    pub fn new(silent: bool) -> Result<Self> {
        unsafe {
            static INIT: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
            if !*INIT.get_or_init(|| {
                let nil = std::ptr::null_mut();
                gst_init_check(nil, nil, nil) != 0
            }) {
                return Err("GStreamer недоступен".into());
            }
            let element = gst_element_factory_make(c"playbin3".as_ptr(), END);
            if element.is_null() {
                return Err("Установите GStreamer playback".into());
            }
            gst_object_ref_sink(element);
            let bus = gst_element_get_bus(element);
            let eq = gst_element_factory_make(c"equalizer-10bands".as_ptr(), END);
            let player = Self {
                element,
                bus,
                eq,
                active: false,
                buffering: false,
                playing: false,
            };
            g_object_set(
                element,
                c"flags".as_ptr(),
                0x112u32,
                c"buffer-duration".as_ptr(),
                10_000 * MS,
                END,
            );
            if !eq.is_null() {
                gst_object_ref_sink(eq);
                g_object_set(element, c"audio-filter".as_ptr(), eq, END);
            }
            if silent {
                let sink = gst_element_factory_make(c"fakesink".as_ptr(), END);
                if sink.is_null() {
                    return Err("Нет GStreamer fakesink".into());
                }
                gst_object_ref_sink(sink);
                g_object_set(sink, c"sync".as_ptr(), 1i32, END);
                g_object_set(element, c"audio-sink".as_ptr(), sink, END);
                gst_object_unref(sink);
            }
            Ok(player)
        }
    }
    pub fn volume(&self, v: f64) {
        unsafe {
            g_object_set(
                self.element,
                c"volume".as_ptr(),
                v.clamp(0., 1.).powi(2),
                END,
            )
        }
    }
    pub fn equalizer(&self, settings: &V) -> Result<()> {
        if self.eq.is_null() {
            return Err("Установите GStreamer equalizer".into());
        }
        for i in 0..10 {
            let key = CString::new(format!("band{i}"))?;
            let gain = if settings["eqOn"] == true {
                settings["eq"][i]
                    .as_f64()
                    .unwrap_or_default()
                    .clamp(-12., 12.)
            } else {
                0.
            };
            unsafe { g_object_set(self.eq, key.as_ptr(), gain, END) }
        }
        Ok(())
    }
    pub fn stop(&mut self) {
        unsafe {
            gst_element_set_state(self.element, NULL);
        }
        self.active = false;
        self.buffering = false;
        self.playing = false;
    }
    pub fn open(&mut self, uri: &str) -> Result<()> {
        self.stop();
        let uri = CString::new(uri)?;
        unsafe { g_object_set(self.element, c"uri".as_ptr(), uri.as_ptr(), END) }
        self.active = true;
        self.play(true)
    }
    pub fn active(&self) -> bool {
        self.active
    }
    pub fn play(&mut self, on: bool) -> Result<()> {
        let state = if on && !self.buffering {
            PLAYING
        } else {
            PAUSED
        };
        if unsafe { gst_element_set_state(self.element, state) } == 0 {
            self.stop();
            return Err("Не удалось открыть аудиопоток".into());
        }
        self.playing = on;
        Ok(())
    }
    pub fn seek(&self, ms: u64) -> bool {
        let ns = ms.min((i64::MAX / MS) as u64) as i64 * MS;
        unsafe { gst_element_seek_simple(self.element, TIME, 1 | 2, ns) != 0 }
    }
    pub fn position(&self) -> (u64, u64) {
        let (mut pos, mut dur) = (0, 0);
        unsafe {
            gst_element_query_position(self.element, TIME, &mut pos);
            gst_element_query_duration(self.element, TIME, &mut dur);
        }
        ((pos.max(0) / MS) as u64, (dur.max(0) / MS) as u64)
    }
    /// True once per natural end. Ignore routine messages and never log signed URLs.
    pub fn poll(&mut self) -> Result<bool> {
        unsafe {
            while self.active {
                let msg = gst_bus_pop_filtered(self.bus, EVENTS);
                if msg.is_null() {
                    break;
                }
                let error = gst_message_has_name(msg, c"GstMessageError".as_ptr()) != 0;
                let buffering = gst_message_has_name(msg, c"GstMessageBuffering".as_ptr()) != 0;
                let mut percent = 100;
                if buffering {
                    gst_message_parse_buffering(msg, &mut percent)
                }
                gst_message_unref(msg);
                if error {
                    self.stop();
                    return Err("Ошибка потока. Проверьте сеть и кодеки GStreamer.".into());
                }
                if !buffering {
                    self.stop();
                    return Ok(true);
                }
                if self.buffering != (percent < 100) {
                    self.buffering = percent < 100;
                    self.play(self.playing)?;
                }
            }
        }
        Ok(false)
    }
}
impl Drop for Player {
    fn drop(&mut self) {
        self.stop();
        unsafe {
            gst_object_unref(self.bus);
            gst_object_unref(self.element);
            if !self.eq.is_null() {
                gst_object_unref(self.eq)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{thread, time::Duration};
    #[test]
    fn play_seek_pause_and_finish_silence() -> Result<()> {
        let _guard = PIPELINE_TEST.lock().unwrap();
        let mut player = Player::new(true)?;
        let path = env::temp_dir().join(format!("sonora-{}-{}.wav", std::process::id(), now()));
        let mut wav = b"RIFF".to_vec();
        wav.extend(16036u32.to_le_bytes());
        wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
        for val in [8000u32, 16000, 0x100002] {
            wav.extend(val.to_le_bytes())
        }
        wav.extend(b"data");
        wav.extend(16000u32.to_le_bytes());
        wav.resize(16044, 0);
        fs::write(&path, wav)?;
        let uri = reqwest::Url::from_file_path(&path).unwrap();
        player.volume(0.5);
        player.equalizer(&json!({"eqOn":true,"eq":[1.5,-2.0]}))?;
        player.open(uri.as_str())?;
        for _ in 0..100 {
            thread::sleep(Duration::from_millis(10));
            assert!(!player.poll()?);
            if player.position().0 > 0 {
                break;
            }
        }
        player.play(false)?;
        assert_eq!(player.position().1, 1000);
        assert!(player.seek(900));
        player.play(true)?;
        for _ in 0..150 {
            thread::sleep(Duration::from_millis(10));
            if player.poll()? {
                break;
            }
        }
        assert!(!player.active());
        fs::remove_file(path)?;
        assert!(
            player.open(uri.as_str()).is_err()
                || (0..100).any(|_| {
                    thread::sleep(Duration::from_millis(10));
                    player.poll().is_err()
                })
        );
        Ok(())
    }
}

// Do not run multiple GStreamer pipelines against GLib's shared default
// context at the same time. Production owns a single playback pipeline.
#[cfg(test)]
pub(super) static PIPELINE_TEST: std::sync::Mutex<()> = std::sync::Mutex::new(());
#[cfg(test)]
#[test]
#[ignore = "requires gst-launch, fdkaacenc and hlssink2"]
fn segmented_aac_silence() -> Result<()> {
    let _guard = PIPELINE_TEST.lock().unwrap();
    use std::{process::Command, time::Duration};
    let dir = env::temp_dir().join(format!("sonora-hls-{}-{}", std::process::id(), now()));
    fs::create_dir(&dir)?;
    let result=Command::new("gst-launch-1.0").current_dir(&dir).args(
        "audiotestsrc wave=silence num-buffers=110 ! audioconvert ! fdkaacenc ! aacparse ! hlssink2 target-duration=1".split_whitespace()
    ).output()?;
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert!(dir.join("segment00002.ts").exists());
    let mut p = Player::new(true)?;
    p.open(&local_url(&dir.join("playlist.m3u8"))?)?;
    let mut furthest = 0;
    for _ in 0..400 {
        std::thread::sleep(Duration::from_millis(20));
        if p.poll()? {
            break;
        }
        furthest = furthest.max(p.position().0);
    }
    fs::remove_dir_all(dir)?;
    assert!(furthest >= 2000, "Last playback position {furthest} ms");
    assert!(!p.active());
    Ok(())
}
