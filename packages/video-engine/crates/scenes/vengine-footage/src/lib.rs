use std::path::{Path, PathBuf};
use std::sync::{Condvar, LazyLock, Mutex};

use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{Color, Pixmap, PixmapPaint, Transform};
use vengine_core::audio::{ClipAudio, decode_audio_range};
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, Timeline, ValidationError};

type Result<T> = std::result::Result<T, Error>;

#[cxx::bridge(namespace = "vengine")]
pub mod ffi {
    unsafe extern "C++" {
        include!("vengine-footage/cpp/decoder.h");

        type Decoder;

        /// Opens a clip and sets the output size (w×h). On failure, an error with the path.
        fn new_decoder(path: &str, w: u32, h: u32) -> Result<UniquePtr<Decoder>>;
        /// Length of the video stream (seconds)
        fn duration(self: &Decoder) -> f64;
        /// Width and height of the original video (px)
        fn video_width(self: &Decoder) -> u32;
        fn video_height(self: &Decoder) -> u32;
        /// Time of the frame currently held (seconds), or -1
        fn position(self: &Decoder) -> f64;
        /// The frame visible at t seconds (w×h×4 RGBA). The last frame when past the end.
        fn frame_at(self: Pin<&mut Decoder>, t: f64) -> Vec<u8>;
        /// Same as frame_at but writes directly to out (one copy). false on failure.
        fn frame_into(self: Pin<&mut Decoder>, t: f64, out: &mut [u8]) -> bool;
    }
}

pub use ffi::{Decoder, new_decoder};

// Only one thread uses a decoder at a time (guaranteed by the pool's Mutex). Moving it between threads is safe:
// the libav context keeps no thread-local state.
unsafe impl Send for ffi::Decoder {}

/// When the requested time is at most this far (seconds) after the decoder position, that decoder keeps going (same as kForwardDecodeLimit in C++).
const FORWARD: f64 = 2.0;
/// Maximum size of the decoder pool (whole process)
const MAX_DECODERS: usize = 6;
/// Subtracted so that it stops at the frame just before out (seconds)
const OUT_EPS: f64 = 1e-3;

#[derive(Deserialize, Default)]
struct ClipAudioSpec {
    #[serde(rename = "use", default)]
    on: bool,
    #[serde(default)]
    gain_db: f32,
}

#[derive(Deserialize)]
struct Body {
    clip: String,
    composition_sha256: Option<String>,
    #[serde(rename = "in", default)]
    from: f64,
    out: f64,
    #[serde(default)]
    clip_audio: ClipAudioSpec,
    #[serde(default)]
    grade: Option<Value>,
    /// Zoom [start, end] (slowly along the scene, around focus). No zoom when absent.
    #[serde(default)]
    zoom: Option<[f32; 2]>,
    focus: Option<[f32; 2]>,
    /// "cover" (default; covers the screen and crops the edges) | "contain" (shrinks to show everything, black elsewhere)
    #[serde(default)]
    fit: Option<String>,
    #[serde(default)]
    frame: Option<Frame>,
}

#[derive(Deserialize)]
struct Frame {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

impl Frame {
    fn valid(&self) -> bool {
        self.x >= 0.0
            && self.y >= 0.0
            && self.w > 0.0
            && self.h > 0.0
            && self.x + self.w <= 1.0
            && self.y + self.h <= 1.0
    }

    fn pixels(&self, (w, h): (u32, u32)) -> (u32, u32, u32, u32) {
        let (wf, hf) = (f64::from(w), f64::from(h));
        let x = ((self.x * wf).round() as u32).min(w - 1);
        let y = ((self.y * hf).round() as u32).min(h - 1);
        let right = (((self.x + self.w) * wf).round() as u32).clamp(x + 1, w);
        let bottom = (((self.y + self.h) * hf).round() as u32).clamp(y + 1, h);
        (x, y, right - x, bottom - y)
    }
}

fn frame_error(frame: Option<&Frame>, body: &Value) -> Option<&'static str> {
    match frame {
        None if body.get("frame").is_some() => Some("frame must be an object with x, y, w and h"),
        Some(frame) if !frame.valid() => {
            Some("frame must fit within screen ratios 0–1, with w and h greater than 0")
        }
        Some(_) if body["cuts"].as_array().is_some_and(|cuts| !cuts.is_empty()) => {
            Some("frame cannot be used together with cuts")
        }
        _ => None,
    }
}

/// Allowed zoom range (same as image)
const ZOOM_MAX: f32 = 3.0;

fn focus_error(focus: Option<[f32; 2]>) -> Option<String> {
    let f = focus?;
    f.iter()
        .any(|v| !(0.0..=1.0).contains(v))
        .then(|| format!("focus [{}, {}] must be between 0 and 1", f[0], f[1]))
}

/// Checks fit and zoom (shared by the scene body and `cuts[]` items). A list of error messages.
pub fn fit_zoom_errors(fit: Option<&str>, zoom: Option<[f32; 2]>) -> Vec<String> {
    let mut out = Vec::new();
    let fit = fit.unwrap_or("cover");
    if fit != "cover" && fit != "contain" {
        out.push(format!("fit \"{fit}\" must be cover or contain"));
    }
    for (i, z) in zoom.iter().flatten().enumerate() {
        if !(z.is_finite() && *z > 0.0 && *z <= ZOOM_MAX) {
            out.push(format!(
                "zoom[{i}] {z} must be greater than 0 and at most {ZOOM_MAX}"
            ));
        } else if fit == "cover" && *z < 1.0 {
            out.push(format!(
                "zoom[{i}] {z}: must be at least 1.0 with cover (a smaller value leaves empty edges)"
            ));
        }
    }
    out
}

/// Clip length (seconds). An error with the path when it cannot be opened. 0 when the length is unknown (not given by the container).
pub fn clip_duration(path: &Path) -> Result<f64> {
    let s = path
        .to_str()
        .ok_or_else(|| Error::Scene(format!("the clip path is not UTF-8: {}", path.display())))?;
    if !path.is_file() {
        return Err(Error::Scene(format!(
            "clip file not found: {}",
            path.display()
        )));
    }
    let d = new_decoder(s, 16, 16).map_err(|e| Error::Scene(e.what().to_string()))?;
    Ok(d.duration())
}

fn who(s: &Scene) -> String {
    format!("footage scene [{}]", s.lines.join(", "))
}

fn parse(s: &Scene) -> Result<Body> {
    serde_json::from_value(s.body.clone()).map_err(|e| Error::Scene(format!("{}: {e}", who(s))))
}

/// Finds the clip in the body of scene s relative to dir and compares it with the file recorded when it was composited.
fn clip_path(s: &Scene, body: &Body, dir: &Path) -> Result<PathBuf> {
    let p = dir.join(&body.clip);
    if !p.is_file() {
        return Err(Error::Scene(format!(
            "{}: clip file not found: {}",
            who(s),
            p.display()
        )));
    }
    if let Some(expected) = &body.composition_sha256 {
        use sha2::{Digest, Sha256};
        let mut hash = Sha256::new();
        let mut file = std::fs::File::open(&p)?;
        std::io::copy(&mut file, &mut hash)?;
        if format!("{:x}", hash.finalize()) != *expected {
            return Err(Error::Scene(format!(
                "{}: hash mismatch for the composited clip {}",
                who(s),
                p.display()
            )));
        }
    }
    Ok(p)
}

/// Checks a footage body: the format of clip, in and out, and `0 ≤ in < out`. The core checks rights and fills in the scene number.
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "footage" {
        return Vec::new();
    }
    let err = |msg: String| {
        vec![ValidationError::InvalidBody {
            scene: 0,
            kind: kind.to_string(),
            msg,
        }]
    };
    let b: Body = match serde_json::from_value(body.clone()) {
        Ok(b) => b,
        Err(e) => return err(format!("invalid body: {e}")),
    };
    if b.composition_sha256.as_ref().is_some_and(|hash| {
        hash.len() != 64
            || !hash
                .bytes()
                .all(|v| v.is_ascii_digit() || (b'a'..=b'f').contains(&v))
    }) {
        return err(
            "composition_sha256 must be the SHA-256 of the composited clip in 64 lowercase digits"
                .into(),
        );
    }
    if b.clip.trim().is_empty() {
        return err("clip (the video path) is empty".into());
    }
    if b.from < 0.0 || b.from >= b.out {
        return err(format!(
            "in ({}) must be at least 0 and less than out ({})",
            b.from, b.out
        ));
    }
    if let Some(msg) = frame_error(b.frame.as_ref(), body) {
        return err(msg.into());
    }
    if let Some(msg) = focus_error(b.focus) {
        return err(msg);
    }
    let mut out: Vec<ValidationError> = fit_zoom_errors(b.fit.as_deref(), b.zoom)
        .into_iter()
        .flat_map(err)
        .collect();
    if let Some(Err(e)) = b.grade.as_ref().map(vengine_core::grade::Grade::parse) {
        out.extend(e.into_iter().flat_map(err));
    }
    out
}

/// With `clip_audio.use`, extracts the original audio of the clip's `in..out` as 48kHz mono and makes a `ClipAudio` to place at the scene start.
/// Cuts anything longer than the scene (so that it does not run into the next one). `None` when off.
pub fn clip_audio(scene: &Scene, tl: &Timeline, dir: &Path) -> Result<Option<ClipAudio>> {
    let body = parse(scene)?;
    if !body.clip_audio.on {
        return Ok(None);
    }
    let path = clip_path(scene, &body, dir)?;
    let mut samples = decode_audio_range(&path, Some((body.from, body.out)))
        .map_err(|e| Error::Scene(format!("{}: cannot extract clip_audio: {e}", who(scene))))?;
    let span = tl.scene_span(scene);
    samples.truncate(((span.1 - span.0).max(0.0) * 48000.0).round() as usize);
    Ok(Some(ClipAudio {
        samples,
        at: span.0,
        gain_db: body.clip_audio.gain_db,
    }))
}

struct Slot {
    path: String,
    size: (u32, u32),
    dec: cxx::UniquePtr<Decoder>,
}

#[derive(Default)]
struct PoolState {
    idle: Vec<Slot>,
    /// Number of open decoders (including borrowed ones)
    live: usize,
    /// Most decoders open at once so far (for tests)
    peak: usize,
}

/// Decoder pool shared by all footage scenes
struct SharedPool {
    state: Mutex<PoolState>,
    returned: Condvar,
    max: usize,
}

static POOL: LazyLock<SharedPool> = LazyLock::new(|| SharedPool {
    state: Mutex::new(PoolState::default()),
    returned: Condvar::new(),
    max: std::thread::available_parallelism()
        .map_or(4, |n| n.get())
        .clamp(1, MAX_DECODERS),
});

/// Maximum number of decoders open at once (whole process)
pub fn max_decoders() -> usize {
    POOL.max
}

/// Number of decoders open now (including borrowed ones)
pub fn live_decoders() -> usize {
    POOL.state.lock().map_or(0, |s| s.live)
}

/// Largest number of decoders open at the same time so far
pub fn peak_decoders() -> usize {
    POOL.state.lock().map_or(0, |s| s.peak)
}

enum Pick {
    Use(Slot),
    /// Open a new one (also passes a decoder to close if needed; it is closed outside the lock)
    Open(Option<Slot>),
}

impl SharedPool {
    /// Borrows a decoder for time t of the clip at `path` with `size`. None when it cannot be opened.
    fn borrow(&self, path: &str, size: (u32, u32), t: f64) -> Option<Slot> {
        let mut st = self.state.lock().ok()?;
        loop {
            let same = |s: &Slot| s.path == path && s.size == size;
            let near = st
                .idle
                .iter()
                .enumerate()
                .filter(|(_, s)| {
                    let p = s.dec.position();
                    same(s) && p >= 0.0 && p <= t + 1e-6 && t - p <= FORWARD
                })
                .max_by(|a, b| a.1.dec.position().total_cmp(&b.1.dec.position()))
                .map(|(i, _)| i);
            let pick = if let Some(i) = near {
                Pick::Use(st.idle.swap_remove(i))
            } else if st.live < self.max {
                st.live += 1;
                st.peak = st.peak.max(st.live);
                Pick::Open(None)
            } else if let Some(i) = st.idle.iter().position(same) {
                Pick::Use(st.idle.swap_remove(i))
            } else if !st.idle.is_empty() {
                Pick::Open(Some(st.idle.swap_remove(0)))
            } else {
                st = self.returned.wait(st).ok()?;
                continue;
            };
            drop(st);
            return match pick {
                Pick::Use(s) => Some(s),
                Pick::Open(evicted) => {
                    drop(evicted);
                    match new_decoder(path, size.0, size.1) {
                        Ok(dec) => Some(Slot {
                            path: path.to_string(),
                            size,
                            dec,
                        }),
                        Err(_) => {
                            self.release_slot();
                            None
                        }
                    }
                }
            };
        }
    }

    fn give_back(&self, s: Slot) {
        if let Ok(mut st) = self.state.lock() {
            st.idle.push(s);
        }
        self.returned.notify_one();
    }

    fn release_slot(&self) {
        if let Ok(mut st) = self.state.lock() {
            st.live -= 1;
        }
        self.returned.notify_one();
    }
}

struct Ready {
    path: String,
    /// Decoder output size: the screen size for cover; for contain, the size that fits in the screen with the aspect ratio kept
    size: (u32, u32),
    /// Position and size of the actual frame (the whole screen when not given)
    frame: (u32, u32, u32, u32),
    screen: (u32, u32),
    from: f64,
    out: f64,
    grade: Option<vengine_core::grade::Grade>,
    zoom: Option<[f32; 2]>,
    focus: Option<[f32; 2]>,
}

pub struct FootageScene {
    scene: Scene,
    ready: Option<Ready>,
}

impl FootageScene {
    /// Builds the object used for rendering from the scene definition s.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(FootageScene {
            scene: s.clone(),
            ready: None,
        })
    }
}

impl SceneRenderer for FootageScene {
    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let w = who(&self.scene);
        let body = parse(&self.scene)?;
        if let Some(msg) = frame_error(body.frame.as_ref(), &self.scene.body) {
            return Err(Error::Scene(format!("{w}: {msg}")));
        }
        if let Some(msg) = focus_error(body.focus) {
            return Err(Error::Scene(format!("{w}: {msg}")));
        }
        let frame = body
            .frame
            .as_ref()
            .map_or((0, 0, ctx.size.0, ctx.size.1), |f| f.pixels(ctx.size));
        let target = (frame.2, frame.3);
        let path = clip_path(&self.scene, &body, ctx.episode_dir)?;
        let path_s = path
            .to_str()
            .ok_or_else(|| {
                Error::Scene(format!(
                    "{w}: the clip path is not UTF-8: {}",
                    path.display()
                ))
            })?
            .to_string();
        let d = new_decoder(&path_s, target.0, target.1)
            .map_err(|e| Error::Scene(format!("{w}: {}", e.what())))?;
        let dur = d.duration();
        if let Some(e) = fit_zoom_errors(body.fit.as_deref(), body.zoom)
            .into_iter()
            .next()
        {
            return Err(Error::Scene(format!("{w}: {e}")));
        }
        let size = if body.fit.as_deref() == Some("contain") {
            contain_size((d.video_width(), d.video_height()), target)
        } else {
            target
        };
        if body.from < 0.0 || body.from >= body.out {
            return Err(Error::Scene(format!(
                "{w}: in ({}) must be at least 0 and less than out ({})",
                body.from, body.out
            )));
        }
        if (body.composition_sha256.is_some() && body.out > dur + OUT_EPS)
            || (dur > 0.0 && body.out > dur + 0.05)
        {
            return Err(Error::Scene(format!(
                "{w}: out ({}s) is past the clip length ({dur:.2}s): {}",
                body.out, body.clip
            )));
        }
        drop(d);
        let grade = match body.grade.as_ref().map(vengine_core::grade::Grade::parse) {
            Some(Err(e)) => return Err(Error::Scene(format!("{w}: {}", e.join(", ")))),
            Some(Ok(g)) => Some(g),
            None => None,
        };
        let zoom = body
            .zoom
            .filter(|z| z.iter().any(|v| (v - 1.0).abs() > 1e-4));
        self.ready = Some(Ready {
            path: path_s,
            size,
            frame,
            screen: ctx.size,
            from: body.from,
            out: body.out,
            grade,
            zoom,
            focus: body.focus,
        });
        Ok(())
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        let Some(r) = &self.ready else { return };
        if (pm.width(), pm.height()) != r.screen {
            pm.fill(tiny_skia::Color::BLACK);
            return;
        }
        let (x, y, w, h) = r.frame;
        if (w, h) == r.screen {
            r.draw_frame(pm, ctx);
            return;
        }
        let [red, green, blue, _] = ctx.theme.color.bg;
        pm.fill(Color::from_rgba8(red, green, blue, 255));
        if let Some(mut frame) = Pixmap::new(w, h) {
            r.draw_frame(&mut frame, ctx);
            pm.draw_pixmap(
                x as i32,
                y as i32,
                frame.as_ref(),
                &PixmapPaint::default(),
                Transform::identity(),
                None,
            );
        }
    }
}

impl Ready {
    fn draw_frame(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        let r = self;
        let t = (r.from + (ctx.t - ctx.span.0).max(0.0) as f64)
            .min(r.out - OUT_EPS)
            .max(r.from);
        let scale = r.screen.0.min(r.screen.1) as f32 / 1080.0;
        let target = (pm.width(), pm.height());
        if r.size == target && r.zoom.is_none() {
            if !decode_into(r, t, pm.data_mut()) {
                pm.fill(tiny_skia::Color::BLACK);
            } else if let Some(g) = &r.grade {
                g.apply_scaled(pm, scale);
                g.apply_screen(pm, ctx.frame);
            }
            return;
        }
        pm.fill(tiny_skia::Color::BLACK);
        let Some(mut frame) = Pixmap::new(r.size.0, r.size.1) else {
            return;
        };
        if !decode_into(r, t, frame.data_mut()) {
            return;
        }
        if let Some(g) = &r.grade {
            g.apply_scaled(&mut frame, scale);
        }
        let z = match r.zoom {
            Some(z) => {
                z[0] + (z[1] - z[0]) * vengine_core::effects::prog(ctx.t, ctx.span.0, ctx.span.1)
            }
            None => 1.0,
        };
        let (sw, sh) = (target.0 as f32, target.1 as f32);
        let (fw, fh) = (r.size.0 as f32, r.size.1 as f32);
        let [x, y] = r.focus.unwrap_or([0.5, 0.5]);
        let tr = tiny_skia::Transform::from_row(
            z,
            0.0,
            0.0,
            z,
            (sw - fw) * 0.5 + fw * x * (1.0 - z),
            (sh - fh) * 0.5 + fh * y * (1.0 - z),
        );
        let paint = tiny_skia::PixmapPaint {
            quality: tiny_skia::FilterQuality::Bilinear,
            ..tiny_skia::PixmapPaint::default()
        };
        pm.draw_pixmap(0, 0, frame.as_ref(), &paint, tr, None);
        if let Some(g) = &r.grade {
            g.apply_screen(pm, ctx.frame);
        }
    }
}

/// Writes the frame at time t to `out` (r.size RGBA) with a decoder from the shared pool. false on failure.
fn decode_into(r: &Ready, t: f64, out: &mut [u8]) -> bool {
    POOL.borrow(&r.path, r.size, t).is_some_and(|mut slot| {
        let ok = slot.dec.pin_mut().frame_into(t, out);
        POOL.give_back(slot);
        ok
    })
}

/// Size of the original `src` shrunk to fit entirely in `screen`, keeping its aspect ratio (not rounded to even px). The screen size when the original size is unknown.
pub fn contain_size(src: (u32, u32), screen: (u32, u32)) -> (u32, u32) {
    if src.0 == 0 || src.1 == 0 {
        return screen;
    }
    let k = (screen.0 as f64 / src.0 as f64).min(screen.1 as f64 / src.1 as f64);
    (
        ((src.0 as f64 * k).round() as u32).clamp(1, screen.0),
        ((src.1 as f64 * k).round() as u32).clamp(1, screen.1),
    )
}

/// Scene kind definition. The registry and `vengine schema` read it.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "footage",
    desc: "Video clip",
    fields: &[
        vengine_core::kind::field("clip", "path", true, "Clip file (relative to base_dir)"),
        vengine_core::kind::field("in", "seconds", false, "Start point (default 0)"),
        vengine_core::kind::field(
            "out",
            "seconds",
            true,
            "End point (greater than in, at most the clip length)",
        ),
        vengine_core::kind::field(
            "rights",
            "string",
            true,
            "Basis for use (validation error when empty)",
        ),
        vengine_core::kind::field(
            "composition_sha256",
            "string",
            false,
            "SHA-256 of the clip output by compose",
        ),
        vengine_core::kind::field(
            "clip_audio",
            "{use?, gain_db?}",
            false,
            "Puts the clip's original audio in the mix",
        ),
        vengine_core::kind::field("credit", "string", false, "Small credit text"),
        vengine_core::kind::field(
            "caption_box",
            "boolean",
            false,
            "Background box behind subtitles",
        ),
        vengine_core::kind::field(
            "embedded_captions",
            "boolean",
            false,
            "Leaves out our subtitles when the original video already has them burned in",
        ),
        vengine_core::kind::field("grade", "object", false, "Color treatment"),
        vengine_core::kind::field("fit", "\"cover\"|\"contain\"", false, "Fit (default cover)"),
        vengine_core::kind::field("focus", "[x, y]", false, "Zoom center after fitting (0–1)"),
        vengine_core::kind::field("zoom", "[start, end]", false, "Slow zoom"),
        vengine_core::kind::field(
            "frame",
            "{x, y, w, h}",
            false,
            "Video box given as ratios of the screen",
        ),
        vengine_core::kind::field("cuts", "array", false, "Cuts within the scene"),
    ],
    example: r#"{"kind":"footage","lines":["n01"],"clip":"a.mp4","in":0,"out":1,"rights":"자체 촬영"}"#,
    build: kind_build,
    validate: kind_validate,
};

/// Creates the renderer for the scene definition s.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(FootageScene::from_scene(s)?))
}

/// Checks the format of the scene body and returns the invalid fields and reasons.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("footage", body)
}
