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

        /// 클립을 열고 출력 크기(w×h)를 정한다. 실패하면 경로를 담은 오류.
        fn new_decoder(path: &str, w: u32, h: u32) -> Result<UniquePtr<Decoder>>;
        /// 영상 스트림 길이(초)
        fn duration(self: &Decoder) -> f64;
        /// 원본 영상 폭·높이(px)
        fn video_width(self: &Decoder) -> u32;
        fn video_height(self: &Decoder) -> u32;
        /// 지금 들고 있는 프레임 시각(초), 없으면 -1
        fn position(self: &Decoder) -> f64;
        /// t초에 보이는 프레임(w×h×4 RGBA). 끝을 넘으면 마지막 프레임.
        fn frame_at(self: Pin<&mut Decoder>, t: f64) -> Vec<u8>;
        /// frame_at과 같되 out에 바로 쓴다(복사 1회). 실패하면 false.
        fn frame_into(self: Pin<&mut Decoder>, t: f64, out: &mut [u8]) -> bool;
    }
}

pub use ffi::{Decoder, new_decoder};

// 디코더는 한 번에 한 스레드만 쓴다(풀의 Mutex가 보장). 스레드 사이로 옮기는 것은 안전하다:
// libav 문맥은 스레드 지역 상태를 쓰지 않는다.
unsafe impl Send for ffi::Decoder {}

/// 요청 시각이 디코더 위치보다 이만큼(초) 이하로 뒤면 그 디코더를 이어서 쓴다(C++의 kForwardDecodeLimit와 같다).
const FORWARD: f64 = 2.0;
/// 디코더 풀 상한(프로세스 전체)
const MAX_DECODERS: usize = 6;
/// out 직전 프레임에서 멈추도록 빼는 값(초)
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
    /// 확대 [처음, 끝](장면 진행에 따라 천천히, focus 기준). 없으면 확대하지 않는다.
    #[serde(default)]
    zoom: Option<[f32; 2]>,
    focus: Option<[f32; 2]>,
    /// "cover"(기본, 화면을 덮고 가장자리를 자른다) | "contain"(다 보이게 줄이고 남는 곳은 검정)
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
        None if body.get("frame").is_some() => Some("frame은 x, y, w, h를 담은 객체여야 합니다"),
        Some(frame) if !frame.valid() => {
            Some("frame은 화면 비율 0~1 안에 들어가고 w, h가 0보다 커야 합니다")
        }
        Some(_) if body["cuts"].as_array().is_some_and(|cuts| !cuts.is_empty()) => {
            Some("frame은 cuts와 함께 사용할 수 없습니다")
        }
        _ => None,
    }
}

/// 확대율 허용 범위(image와 같다)
const ZOOM_MAX: f32 = 3.0;

fn focus_error(focus: Option<[f32; 2]>) -> Option<String> {
    let f = focus?;
    f.iter()
        .any(|v| !(0.0..=1.0).contains(v))
        .then(|| format!("focus [{}, {}]는 0–1 범위여야 합니다", f[0], f[1]))
}

/// fit·zoom 검사(장면 본문과 `cuts[]` 항목이 함께 쓴다). 오류 문장 목록.
pub fn fit_zoom_errors(fit: Option<&str>, zoom: Option<[f32; 2]>) -> Vec<String> {
    let mut out = Vec::new();
    let fit = fit.unwrap_or("cover");
    if fit != "cover" && fit != "contain" {
        out.push(format!("fit \"{fit}\"는 cover 또는 contain이어야 합니다"));
    }
    for (i, z) in zoom.iter().flatten().enumerate() {
        if !(z.is_finite() && *z > 0.0 && *z <= ZOOM_MAX) {
            out.push(format!(
                "zoom[{i}] {z}는 0보다 크고 {ZOOM_MAX} 이하여야 합니다"
            ));
        } else if fit == "cover" && *z < 1.0 {
            out.push(format!(
                "zoom[{i}] {z}: cover에서는 1.0 이상이어야 합니다(작으면 가장자리가 비어 보인다)"
            ));
        }
    }
    out
}

/// 클립 길이(초). 열 수 없으면 경로를 담은 오류. 길이를 모르면(컨테이너가 주지 않음) 0.
pub fn clip_duration(path: &Path) -> Result<f64> {
    let s = path
        .to_str()
        .ok_or_else(|| Error::Scene(format!("clip 경로가 UTF-8이 아니다: {}", path.display())))?;
    if !path.is_file() {
        return Err(Error::Scene(format!(
            "clip 파일이 없다: {}",
            path.display()
        )));
    }
    let d = new_decoder(s, 16, 16).map_err(|e| Error::Scene(e.what().to_string()))?;
    Ok(d.duration())
}

fn who(s: &Scene) -> String {
    format!("footage 장면 [{}]", s.lines.join(", "))
}

fn parse(s: &Scene) -> Result<Body> {
    serde_json::from_value(s.body.clone()).map_err(|e| Error::Scene(format!("{}: {e}", who(s))))
}

/// 장면 s의 본문 body에서 dir 기준 클립을 찾아 합성 시 기록한 파일과 대조한다.
fn clip_path(s: &Scene, body: &Body, dir: &Path) -> Result<PathBuf> {
    let p = dir.join(&body.clip);
    if !p.is_file() {
        return Err(Error::Scene(format!(
            "{}: clip 파일이 없다: {}",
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
                "{}: 합성 클립 해시 불일치 {}",
                who(s),
                p.display()
            )));
        }
    }
    Ok(p)
}

/// footage 본문 검사: clip·in·out 형식과 `0 ≤ in < out`. rights는 코어가 검사한다. 장면 번호는 코어가 채운다.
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
        Err(e) => return err(format!("본문 형식 오류: {e}")),
    };
    if b.composition_sha256.as_ref().is_some_and(|hash| {
        hash.len() != 64
            || !hash
                .bytes()
                .all(|v| v.is_ascii_digit() || (b'a'..=b'f').contains(&v))
    }) {
        return err("composition_sha256에는 합성 클립의 SHA-256 소문자 64자리를 지정합니다".into());
    }
    if b.clip.trim().is_empty() {
        return err("clip(영상 파일 경로)이 비어 있습니다".into());
    }
    if b.from < 0.0 || b.from >= b.out {
        return err(format!(
            "in({})은 0 이상이고 out({})보다 작아야 합니다",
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

/// `clip_audio.use`이면 클립의 `in..out` 원음을 48kHz 모노로 뽑아 장면 시작에 놓을 `ClipAudio`를 만든다.
/// 장면보다 긴 부분은 자른다(다음 장면으로 넘치지 않게). 꺼져 있으면 `None`.
pub fn clip_audio(scene: &Scene, tl: &Timeline, dir: &Path) -> Result<Option<ClipAudio>> {
    let body = parse(scene)?;
    if !body.clip_audio.on {
        return Ok(None);
    }
    let path = clip_path(scene, &body, dir)?;
    let mut samples = decode_audio_range(&path, Some((body.from, body.out)))
        .map_err(|e| Error::Scene(format!("{}: clip_audio를 뽑을 수 없다: {e}", who(scene))))?;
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
    /// 열려 있는 디코더 수(빌려 간 것 포함)
    live: usize,
    /// 지금까지 가장 많이 열려 있던 수(시험용)
    peak: usize,
}

/// 모든 footage 장면이 함께 쓰는 디코더 풀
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

/// 동시에 열 수 있는 디코더 수 상한(프로세스 전체)
pub fn max_decoders() -> usize {
    POOL.max
}

/// 지금 열려 있는 디코더 수(빌려 간 것 포함)
pub fn live_decoders() -> usize {
    POOL.state.lock().map_or(0, |s| s.live)
}

/// 지금까지 동시에 열려 있던 디코더 수의 최댓값
pub fn peak_decoders() -> usize {
    POOL.state.lock().map_or(0, |s| s.peak)
}

enum Pick {
    Use(Slot),
    /// 새로 연다(필요하면 닫을 디코더를 함께 넘긴다: 잠금 밖에서 닫는다)
    Open(Option<Slot>),
}

impl SharedPool {
    /// `path`·`size` 클립의 시각 t에 쓸 디코더를 빌린다. 열 수 없으면 None.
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
    /// 디코더 출력 크기: cover는 화면 크기, contain은 비율을 지켜 화면 안에 든 크기
    size: (u32, u32),
    /// 실제 프레임의 위치와 크기(지정하지 않으면 화면 전체)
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
    /// 장면 정의 s를 읽어 렌더링에 사용할 객체를 만든다.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(FootageScene {
            scene: s.clone(),
            ready: None,
        })
    }
}

impl SceneRenderer for FootageScene {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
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
                    "{w}: clip 경로가 UTF-8이 아니다: {}",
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
                "{w}: in({})은 0 이상이고 out({})보다 작아야 한다",
                body.from, body.out
            )));
        }
        if (body.composition_sha256.is_some() && body.out > dur + OUT_EPS)
            || (dur > 0.0 && body.out > dur + 0.05)
        {
            return Err(Error::Scene(format!(
                "{w}: out({}초)이 클립 길이({dur:.2}초)를 넘는다: {}",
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

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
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

/// 공유 풀의 디코더로 시각 t 프레임을 `out`(r.size RGBA)에 쓴다. 실패하면 false.
fn decode_into(r: &Ready, t: f64, out: &mut [u8]) -> bool {
    POOL.borrow(&r.path, r.size, t).is_some_and(|mut slot| {
        let ok = slot.dec.pin_mut().frame_into(t, out);
        POOL.give_back(slot);
        ok
    })
}

/// 원본 `src`를 비율을 지켜 화면 `screen` 안에 다 들게 줄인 크기(짝수 px로 맞추지 않는다). 원본 크기를 모르면 화면 크기.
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

/// 장면 종류 정의. 레지스트리와 `vengine schema`가 이것을 읽는다.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "footage",
    desc: "영상 클립",
    fields: &[
        vengine_core::kind::field("clip", "경로", true, "클립 파일(base_dir 기준)"),
        vengine_core::kind::field("in", "초", false, "시작 지점(기본 0)"),
        vengine_core::kind::field("out", "초", true, "끝 지점(in보다 크고 클립 길이 이하)"),
        vengine_core::kind::field("rights", "문자열", true, "사용 근거(비면 검증 오류)"),
        vengine_core::kind::field(
            "composition_sha256",
            "문자열",
            false,
            "compose가 출력한 클립의 SHA-256",
        ),
        vengine_core::kind::field(
            "clip_audio",
            "{use?, gain_db?}",
            false,
            "클립 원음을 믹스에 넣는다",
        ),
        vengine_core::kind::field("credit", "문자열", false, "작은 출처 글자"),
        vengine_core::kind::field("caption_box", "불리언", false, "자막 뒤 배경 상자"),
        vengine_core::kind::field(
            "embedded_captions",
            "불리언",
            false,
            "기존 영상에 자막이 합성된 경우 중복 표시를 생략한다",
        ),
        vengine_core::kind::field("grade", "객체", false, "색 처리"),
        vengine_core::kind::field("fit", "\"cover\"|\"contain\"", false, "맞춤(기본 cover)"),
        vengine_core::kind::field("focus", "[x, y]", false, "맞춤 처리 후 확대 중심(0–1)"),
        vengine_core::kind::field("zoom", "[처음, 끝]", false, "천천히 확대"),
        vengine_core::kind::field("frame", "{x, y, w, h}", false, "화면 비율로 정한 영상 상자"),
        vengine_core::kind::field("cuts", "배열", false, "장면 안 컷 전환"),
    ],
    example: r#"{"kind":"footage","lines":["n01"],"clip":"a.mp4","in":0,"out":1,"rights":"자체 촬영"}"#,
    build: kind_build,
    validate: kind_validate,
};

/// 장면 정의 s에 해당하는 렌더러를 생성한다.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(FootageScene::from_scene(s)?))
}

/// 장면 본문 body의 형식을 검사해 잘못된 필드와 이유를 반환한다.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("footage", body)
}
