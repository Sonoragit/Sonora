//! Shared Cairo renderer for the GTK drawing area and headless visual checks.
use super::*;
use std::collections::HashMap;
use std::ffi::{c_char, c_void, CString};
use std::ptr::null_mut;
use std::sync::LazyLock;
pub type Ptr = *mut c_void;
#[link(name = "cairo")]
extern "C" {
    fn cairo_image_surface_create(fmt: i32, w: i32, h: i32) -> Ptr;
    fn cairo_surface_write_to_png(surface: Ptr, file: *const c_char) -> i32;
    fn cairo_surface_destroy(surface: Ptr);
    fn cairo_create(surface: Ptr) -> Ptr;
    fn cairo_destroy(cr: Ptr);
    fn cairo_set_source_rgba(cr: Ptr, r: f64, g: f64, b: f64, a: f64);
    fn cairo_fill(cr: Ptr);
    fn cairo_arc(cr: Ptr, x: f64, y: f64, r: f64, a: f64, b: f64);
    fn cairo_new_path(cr: Ptr);
    fn cairo_close_path(cr: Ptr);
    fn cairo_move_to(cr: Ptr, x: f64, y: f64);
    fn cairo_save(cr: Ptr);
    fn cairo_restore(cr: Ptr);
    fn cairo_translate(cr: Ptr, x: f64, y: f64);
    fn cairo_scale(cr: Ptr, x: f64, y: f64);
    fn cairo_clip(cr: Ptr);
    fn cairo_paint_with_alpha(cr: Ptr, a: f64);
    fn cairo_pattern_create_linear(x: f64, y: f64, x2: f64, y2: f64) -> Ptr;
    fn cairo_pattern_add_color_stop_rgb(p: Ptr, offset: f64, r: f64, g: f64, b: f64);
    fn cairo_set_source(cr: Ptr, p: Ptr);
    fn cairo_pattern_destroy(p: Ptr);
}
#[link(name = "pangocairo-1.0")]
extern "C" {
    fn pango_cairo_create_layout(cr: Ptr) -> Ptr;
    fn pango_cairo_show_layout(cr: Ptr, layout: Ptr);
}
#[link(name = "pango-1.0")]
extern "C" {
    fn pango_font_description_new() -> Ptr;
    fn pango_font_description_free(font: Ptr);
    fn pango_font_description_set_family(font: Ptr, family: *const c_char);
    fn pango_font_description_set_absolute_size(font: Ptr, size: f64);
    fn pango_font_description_set_weight(font: Ptr, weight: i32);
    fn pango_layout_set_font_description(layout: Ptr, font: Ptr);
    fn pango_layout_set_text(layout: Ptr, text: *const c_char, len: i32);
    fn pango_layout_set_single_paragraph_mode(layout: Ptr, enabled: i32);
    fn pango_layout_set_alignment(layout: Ptr, align: i32);
    fn pango_layout_set_width(layout: Ptr, width: i32);
    fn pango_layout_set_ellipsize(layout: Ptr, mode: i32);
    fn pango_layout_get_pixel_size(layout: Ptr, w: *mut i32, h: *mut i32);
}
#[link(name = "gdk-3")]
extern "C" {
    fn gdk_cairo_set_source_pixbuf(cr: Ptr, pix: Ptr, x: f64, y: f64);
}
#[link(name = "gdk_pixbuf-2.0")]
extern "C" {
    fn gdk_pixbuf_loader_new_with_type(format: *const c_char, err: Ptr) -> Ptr;
    fn gdk_pixbuf_loader_set_size(loader: Ptr, w: i32, h: i32);
    fn gdk_pixbuf_loader_write(loader: Ptr, data: *const u8, len: usize, err: Ptr) -> i32;
    fn gdk_pixbuf_loader_close(loader: Ptr, err: Ptr) -> i32;
    fn gdk_pixbuf_loader_get_pixbuf(loader: Ptr) -> Ptr;
    fn gdk_pixbuf_scale_simple(pix: Ptr, w: i32, h: i32, method: i32) -> Ptr;
    fn gdk_pixbuf_get_width(pix: Ptr) -> i32;
    fn gdk_pixbuf_get_height(pix: Ptr) -> i32;
}
#[link(name = "gobject-2.0")]
extern "C" {
    fn g_object_ref(obj: Ptr) -> Ptr;
    fn g_object_unref(obj: Ptr);
}
pub struct Image(Ptr);
impl Drop for Image {
    fn drop(&mut self) {
        unsafe { g_object_unref(self.0) }
    }
}
impl Image {
    pub fn pixbuf(&self) -> Ptr {
        self.0
    }
    pub fn small(&self, size: i32) -> Option<Self> {
        let p = unsafe { gdk_pixbuf_scale_simple(self.0, size, size, 2) };
        (!p.is_null()).then_some(p).map(Image)
    }
    pub fn cover(data: &[u8]) -> Option<Self> {
        let kind = if data.starts_with(b"\x89PNG") {
            c"png"
        } else if data.starts_with(&[255, 216, 255]) {
            c"jpeg"
        } else if data.get(8..12) == Some(b"WEBP") {
            c"webp"
        } else {
            return None;
        };
        Self::decode(data, kind, 500)
    }
    fn decode(data: &[u8], kind: &std::ffi::CStr, size: i32) -> Option<Self> {
        unsafe {
            let loader = gdk_pixbuf_loader_new_with_type(kind.as_ptr(), null_mut());
            if loader.is_null() {
                return None;
            }
            gdk_pixbuf_loader_set_size(loader, size, size);
            let written = gdk_pixbuf_loader_write(loader, data.as_ptr(), data.len(), null_mut());
            let ok = gdk_pixbuf_loader_close(loader, null_mut());
            let pix = gdk_pixbuf_loader_get_pixbuf(loader);
            let image =
                (written != 0 && ok != 0 && !pix.is_null()).then(|| Image(g_object_ref(pix)));
            g_object_unref(loader);
            image
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Rect(pub f64, pub f64, pub f64, pub f64);
impl Rect {
    pub fn contains(self, x: f64, y: f64) -> bool {
        x >= self.0 && y >= self.1 && x < self.0 + self.2 && y < self.1 + self.3
    }
    pub fn center(self) -> (f64, f64) {
        (self.0 + self.2 / 2., self.1 + self.3 / 2.)
    }
}
pub type Color = u32;
fn rgb(c: Color) -> [f64; 3] {
    [c >> 16, (c >> 8) & 255, c & 255].map(|n| n as f64 / 255.)
}
#[derive(Default)]
pub struct Icons(HashMap<(&'static str, Color, i32), Image>);
pub struct Canvas<'a> {
    cr: Ptr,
    layout: Ptr,
    gradient: Vec<Color>,
    font: Ptr,
    icons: &'a mut Icons,
}
impl Drop for Canvas<'_> {
    fn drop(&mut self) {
        unsafe {
            g_object_unref(self.layout);
            pango_font_description_free(self.font);
        }
    }
}
impl<'a> Canvas<'a> {
    /// Caller supplies a valid Cairo context for the duration of this frame.
    pub unsafe fn new(cr: Ptr, icons: &'a mut Icons) -> Self {
        let layout = pango_cairo_create_layout(cr);
        let font = pango_font_description_new();
        pango_font_description_set_family(font, c"Segoe UI,Inter,Sans".as_ptr());
        pango_layout_set_ellipsize(layout, 3);
        pango_layout_set_single_paragraph_mode(layout, 1);
        Self {
            cr,
            layout,
            gradient: Vec::new(),
            font,
            icons,
        }
    }
    pub fn gradient(&mut self, values: &V) {
        self.gradient = list(values)
            .iter()
            .filter_map(|v| {
                let hex = s(v).strip_prefix('#')?;
                if hex.len() != 6 {
                    return None;
                }
                u32::from_str_radix(hex, 16).ok()
            })
            .collect();
        if self.gradient.len() < 2 {
            self.gradient = vec![0x7b2ff7, 0xf107a3, 0xff8a3d]
        }
    }
    fn color(&self, c: Color, a: f64) {
        let [r, g, b] = rgb(c);
        unsafe { cairo_set_source_rgba(self.cr, r, g, b, a) }
    }
    fn path(&self, Rect(x, y, w, h): Rect, r: f64) {
        use std::f64::consts::FRAC_PI_2 as q;
        let r = r.min(w / 2.).min(h / 2.).max(0.);
        unsafe {
            cairo_new_path(self.cr);
            cairo_arc(self.cr, x + w - r, y + r, r, -q, 0.);
            cairo_arc(self.cr, x + w - r, y + h - r, r, 0., q);
            cairo_arc(self.cr, x + r, y + h - r, r, q, 2. * q);
            cairo_arc(self.cr, x + r, y + r, r, 2. * q, 3. * q);
            cairo_close_path(self.cr);
        }
    }
    fn ink(&self, b: Rect, c: Color, alpha: f64) {
        unsafe {
            if c == GRADIENT {
                let p = cairo_pattern_create_linear(b.0, 0., b.0 + b.2, 0.);
                for (i, &col) in self.gradient.iter().enumerate() {
                    let offset = i as f64 / (self.gradient.len() - 1) as f64;
                    let [r, g, b] = rgb(col);
                    cairo_pattern_add_color_stop_rgb(p, offset, r, g, b);
                }
                cairo_set_source(self.cr, p);
                cairo_pattern_destroy(p);
            } else {
                self.color(c, alpha)
            }
        }
    }
    pub fn rect(&self, b: Rect, r: f64, c: Color, a: f64) {
        if b.2 <= 0. || b.3 <= 0. {
            return;
        }
        self.path(b, r);
        self.ink(b, c, a);
        unsafe { cairo_fill(self.cr) }
    }
    pub fn text(&self, t: &str, b: Rect, sz: f64, weight: i32, c: Color, align: i32) {
        if b.2 <= 0. {
            return;
        }
        unsafe {
            pango_font_description_set_absolute_size(self.font, sz * 1024.);
            pango_font_description_set_weight(self.font, weight);
            pango_layout_set_font_description(self.layout, self.font);
            pango_layout_set_width(self.layout, (b.2 * 1024.) as i32);
            pango_layout_set_alignment(self.layout, align);
            pango_layout_set_text(self.layout, t.as_ptr().cast(), t.len() as i32);
            let mut height = 0;
            pango_layout_get_pixel_size(self.layout, null_mut(), &mut height);
            cairo_move_to(self.cr, b.0, (b.1 + (b.3 - height as f64) / 2.).round());
            self.ink(b, c, 1.);
            pango_cairo_show_layout(self.cr, self.layout);
        }
    }
    pub fn image(&self, img: &Image, b: Rect, r: f64, a: f64) {
        unsafe {
            cairo_save(self.cr);
            self.path(b, r);
            cairo_clip(self.cr);
            cairo_translate(self.cr, b.0, b.1);
            cairo_scale(
                self.cr,
                b.2 / gdk_pixbuf_get_width(img.0) as f64,
                b.3 / gdk_pixbuf_get_height(img.0) as f64,
            );
            gdk_cairo_set_source_pixbuf(self.cr, img.0, 0., 0.);
            cairo_paint_with_alpha(self.cr, a);
            cairo_restore(self.cr);
        }
    }
    pub fn icon(&mut self, name: &'static str, b: Rect, size: i32, c: Color) {
        static PATHS: LazyLock<V> =
            LazyLock::new(|| serde_json::from_str(include_str!("icons.json")).unwrap());
        let key = (name, c, size);
        if !self.icons.0.contains_key(&key) {
            let path = s(&PATHS[name]);
            let ink = if matches!(name, "toggle" | "pause" | "prev" | "next" | "more") {
                "fill"
            } else {
                "stroke"
            };
            let width = if name == "note" { 1.2 } else { 1.8 };
            let svg = format!(
                r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"><g {ink}="#{c:06x}">{path}</g></svg>"##
            );
            let Some(img) = Image::decode(svg.as_bytes(), c"svg", size * 2) else {
                return;
            };
            if self.icons.0.len() >= 128 {
                self.icons.0.clear()
            }
            self.icons.0.insert(key, img);
        }
        let (x, y) = b.center();
        let k = size as f64;
        self.image(
            &self.icons.0[&key],
            Rect(x - k / 2., y - k / 2., k, k),
            0.,
            1.,
        );
    }
}
pub const GRADIENT: u32 = u32::MAX;
pub fn snapshot(path: &Path, w: i32, h: i32, draw: impl FnOnce(&mut Canvas)) -> Result<()> {
    let name = CString::new(path.as_os_str().as_encoded_bytes())?;
    unsafe {
        let surface = cairo_image_surface_create(0, w, h);
        let cr = cairo_create(surface);
        draw(&mut Canvas::new(cr, &mut Icons::default()));
        let status = cairo_surface_write_to_png(surface, name.as_ptr());
        cairo_destroy(cr);
        cairo_surface_destroy(surface);
        if status != 0 {
            return Err("Не удалось сохранить снимок".into());
        }
    }
    Ok(())
}
