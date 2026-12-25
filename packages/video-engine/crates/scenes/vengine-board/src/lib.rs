mod line;

use std::path::Path;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{Color, FillRule, LineJoin, PathBuilder, Pixmap, PixmapPaint, Stroke, Transform};
use vengine_core::BoxKind;
use vengine_core::camera::{Camera, View, place};
use vengine_core::draw::{
    Strokes, arrow_paths, box_path, ellipse_path, rounded_rect, solid_paint as paint,
};
use vengine_core::effects::{EXIT_FADE, ease, exit_alpha, prog};
use vengine_core::{
    DrawCtx, Error, Ink, PrepareCtx, Scene, SceneRenderer, TextBox, Theme, TimeRef, ValidationError,
};
use vengine_text::{Align, Run, TextEngine, Weight};

type Result<T> = std::result::Result<T, Error>;

const WHITEBOARD_BG: [u8; 4] = [0xF7, 0xF7, 0xF2, 255];
const MARKER_INK: [u8; 4] = [0x1C, 0x24, 0x30, 255];
const CHALKBOARD_BG: [u8; 3] = [0x1F, 0x3A, 0x2E];
const CHALK_INK: [u8; 4] = [0xF2, 0xF0, 0xE6, 255];
const RED: [u8; 4] = [0xD6, 0x34, 0x3C, 255];
/// 옛 종이: 따뜻한 종이색 바탕. 글자는 채널 배경색(어두우면)이나 먹색으로 쓴다.
const PAPER_BG: [u8; 3] = [0xEE, 0xE4, 0xCC];
const PAPER_INK: [u8; 4] = [0x2A, 0x26, 0x20, 255];
/// 신문지: 누런 회색 종이, 윗단 이중선·아랫단 선, 검은 활자.
const NEWS_BG: [u8; 3] = [0xE6, 0xE2, 0xD6];
const NEWS_RULE: [u8; 3] = [0xB8, 0xB2, 0xA4];
const NEWS_INK: [u8; 4] = [0x1A, 0x1A, 0x1A, 255];
/// 청사진: 파란 설계도 바탕, 모눈, 흰 선.
const BLUEPRINT_BG: [u8; 3] = [0x1B, 0x4A, 0x7E];
const BLUEPRINT_INK: [u8; 4] = [0xEA, 0xF2, 0xFF, 255];
const BLUEPRINT_Y: [u8; 4] = [0xFF, 0xD5, 0x6B, 255];
const BLUEPRINT_R: [u8; 4] = [0xFF, 0x8A, 0x80, 255];
/// 쓸 수 있는 판 이름(장면 `style`·회차 `board_style`)
pub const STYLES: [&str; 6] = [
    "whiteboard",
    "chalkboard",
    "flat",
    "paper",
    "newsprint",
    "blueprint",
];
const LINE_HEIGHT: f32 = 1.3;
const PAD: f32 = 4.0;
const DEFAULT_DUR: f32 = 0.8;
const DEFAULT_PX: f32 = 64.0;
/// 화면에 그려지는 글자의 최소 크기(1080p 기준 px)
pub const MIN_PX: f32 = 28.0;
/// 사진 항목: 기본 나타나는 시간(초)과 액자 테두리 두께(1080p 기준 px)
const IMAGE_DUR: f32 = 0.4;
const PHOTO_FRAME: f32 = 10.0;
/// 도장 항목: 기본 글자 크기·기울기, 테두리 두께(1080p 기준 px), 튀어나오는 시간(초)과 시작 배율
const STAMP_PX: f32 = 96.0;
const STAMP_ROTATE: f32 = -8.0;
const STAMP_LINE: f32 = 6.0;
const STAMP_POP: f32 = 0.25;
const STAMP_FROM: f32 = 1.6;

#[derive(Clone, Copy, PartialEq)]
enum Style {
    White,
    Chalk,
    /// 채널 배경색 위에 채널 글자색·강조색으로 그린다(질감 없음).
    Flat,
    /// 옛 종이(섬유 얼룩·가장자리 그늘)
    Paper,
    /// 신문지(단 구분선·윗단 이중선)
    News,
    /// 청사진(모눈)
    Blueprint,
}

impl Style {
    /// 밝은 바탕이면 밝은 강조색을 어둡게 해서 쓴다.
    fn light(self) -> bool {
        matches!(self, Style::White | Style::Paper | Style::News)
    }

    fn parse(name: &str) -> Option<Style> {
        Some(match name {
            "whiteboard" => Style::White,
            "chalkboard" => Style::Chalk,
            "flat" => Style::Flat,
            "paper" => Style::Paper,
            "newsprint" => Style::News,
            "blueprint" => Style::Blueprint,
            _ => return None,
        })
    }
}

fn default_dur() -> f32 {
    DEFAULT_DUR
}
fn default_px() -> f32 {
    DEFAULT_PX
}
fn default_ink() -> Ink {
    Ink::W
}
fn default_accent() -> Ink {
    Ink::Y
}
fn default_image_dur() -> f32 {
    IMAGE_DUR
}
fn default_stamp_px() -> f32 {
    STAMP_PX
}
fn default_stamp_ink() -> Ink {
    Ink::R
}
fn default_stamp_rotate() -> f32 {
    STAMP_ROTATE
}

#[derive(Deserialize)]
struct Body {
    #[serde(default)]
    style: Option<String>,
    #[serde(default)]
    items: Vec<Value>,
    /// 키프레임 카메라(`vengine_core::camera`). 좌표는 항목과 같은 판 좌표(0–1)다.
    #[serde(default)]
    camera: Option<Value>,
}

#[derive(Deserialize)]
struct TextItem {
    text: String,
    x: f32,
    y: f32,
    #[serde(default = "default_px")]
    px: f32,
    #[serde(default = "default_ink")]
    ink: Ink,
    at: TimeRef,
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
    #[serde(default)]
    until: Option<TimeRef>,
    #[serde(default = "default_dur")]
    dur: f32,
}

#[derive(Deserialize)]
struct ArrowItem {
    from: [f32; 2],
    to: [f32; 2],
    #[serde(default = "default_accent")]
    ink: Ink,
    at: TimeRef,
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
    #[serde(default)]
    until: Option<TimeRef>,
    #[serde(default = "default_dur")]
    dur: f32,
}

/// box·circle 공통
#[derive(Deserialize)]
struct RectItem {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    #[serde(default = "default_accent")]
    ink: Ink,
    at: TimeRef,
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
    #[serde(default)]
    until: Option<TimeRef>,
    #[serde(default = "default_dur")]
    dur: f32,
}

#[derive(Deserialize)]
struct TextMarkItem {
    target: usize,
    #[serde(default = "default_accent")]
    ink: Ink,
    at: TimeRef,
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
    #[serde(default)]
    until: Option<TimeRef>,
    #[serde(default = "default_dur")]
    dur: f32,
}

#[derive(Deserialize)]
struct ListItem {
    items: Vec<String>,
    x: f32,
    y: f32,
    #[serde(default = "default_px")]
    px: f32,
    #[serde(default = "default_ink")]
    ink: Ink,
    step_at: Vec<TimeRef>,
    #[serde(default = "default_dur")]
    dur: f32,
}

/// 사진. `x`,`y`,`w`,`h` 상자를 덮게(cover) 맞춘다.
#[derive(Deserialize)]
struct ImageItem {
    file: String,
    #[serde(default)]
    rights: String,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    at: TimeRef,
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
    #[serde(default)]
    until: Option<TimeRef>,
    #[serde(default = "default_image_dur")]
    dur: f32,
    /// 인쇄 사진처럼 잉크색 테두리(10px)를 두른다.
    #[serde(default)]
    frame: bool,
    /// 상자 가운데 기준 회전(도, 시계 방향)
    #[serde(default)]
    rotate: f32,
}

/// 도장. `x`,`y`는 도장 가운데.
#[derive(Deserialize)]
struct StampItem {
    text: String,
    x: f32,
    y: f32,
    #[serde(default = "default_stamp_px")]
    px: f32,
    #[serde(default = "default_stamp_ink")]
    ink: Ink,
    #[serde(default = "default_stamp_rotate")]
    rotate: f32,
    at: TimeRef,
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
    #[serde(default)]
    until: Option<TimeRef>,
}

/// 한 줄 글자. 미리 그려 둔 비트맵을 가로로 잘라 드러낸다.
struct Line {
    bitmap: Pixmap,
    width: f32,
}

struct Block {
    lines: Vec<Line>,
    x: f32,
    y: f32,
    /// 레이아웃 글자 크기(가상 캔버스 기준 px)
    px: f32,
    line_h: f32,
    at: f32,
    dur: f32,
    until: Option<f32>,
}

struct Entry {
    block: Block,
    bullet: (f32, f32, f32),
}

/// 테두리까지 미리 합성한 사진. 가운데(cx, cy) 기준으로 회전해 놓는다.
struct Photo {
    bitmap: Pixmap,
    cx: f32,
    cy: f32,
    rotate: f32,
    at: f32,
    dur: f32,
    until: Option<f32>,
}

/// 테두리와 글자를 미리 그린 도장 비트맵
struct Stamp {
    bitmap: Pixmap,
    cx: f32,
    cy: f32,
    rotate: f32,
    at: f32,
    until: Option<f32>,
    /// 회전 전 글자 상자(가운데 기준 왼쪽 위 오프셋, 폭, 높이)와 레이아웃 px, 줄 수
    text_box: (f32, f32, f32, f32),
    px: f32,
    lines: usize,
}

enum Prepared {
    Text(Block),
    Stroke(Strokes, Option<f32>),
    List {
        entries: Vec<Entry>,
        bullet_color: [u8; 4],
    },
    Photo(Photo),
    Stamp(Stamp),
}

struct Ready {
    style: Style,
    bg: Pixmap,
    items: Vec<Prepared>,
    /// 세로 화면(9:16)이면 16:9 구성을 그린 가상 캔버스 크기
    virt: Option<(u32, u32)>,
    /// 항목을 준비한 캔버스 크기(구성 크기 × pre)
    lay: (u32, u32),
    camera: Option<Camera>,
}

/// 세로 화면에서 구성을 앉히는 좌우 여백 px
const TALL_MARGIN: f32 = 80.0;

/// 구성의 세로 중심(화면 높이 비율). 자막(62% 지점)과 겹치지 않게 화면 중앙보다 조금 위
const TALL_CENTER_Y: f32 = 0.44;

/// 가상 16:9 캔버스를 화면 폭(여백 제외)에 맞춘 배율과 왼쪽 위 좌표
fn tall_fit(frame: (u32, u32), virt: (u32, u32)) -> (f32, f32, f32) {
    let k = (frame.0 as f32 - 2.0 * TALL_MARGIN) / virt.0 as f32;
    (
        k,
        TALL_MARGIN,
        frame.1 as f32 * TALL_CENTER_Y - virt.1 as f32 * k / 2.0,
    )
}

pub struct BoardScene {
    scene: Scene,
    ready: Option<Ready>,
}

impl BoardScene {
    /// 장면 정의 s를 읽어 렌더링에 사용할 객체를 만든다.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(BoardScene {
            scene: s.clone(),
            ready: None,
        })
    }
}

fn luminance(c: [u8; 4]) -> f32 {
    (0.2126 * c[0] as f32 + 0.7152 * c[1] as f32 + 0.0722 * c[2] as f32) / 255.0
}

/// 흰 바탕에서 안 보이는 밝은 색은 40% 어둡게 한다.
fn for_white(c: [u8; 4]) -> [u8; 4] {
    if luminance(c) > 0.6 {
        [
            (c[0] as f32 * 0.6) as u8,
            (c[1] as f32 * 0.6) as u8,
            (c[2] as f32 * 0.6) as u8,
            255,
        ]
    } else {
        c
    }
}

fn ink_color(style: Style, theme: &Theme, ink: Ink) -> [u8; 4] {
    let c = &theme.color;
    match (style, ink) {
        (Style::White, Ink::W) => MARKER_INK,
        (Style::Chalk, Ink::W) => CHALK_INK,
        (Style::White, Ink::Y) => for_white(c.accent),
        (Style::Chalk, Ink::Y) => c.accent,
        (Style::Flat, Ink::W) => c.ink,
        (Style::Flat, Ink::Y) => c.accent,
        (Style::Paper, Ink::W) => {
            if luminance(c.bg) < 0.3 {
                c.bg
            } else {
                PAPER_INK
            }
        }
        (Style::News, Ink::W) => NEWS_INK,
        (Style::Paper | Style::News, Ink::Y) => for_white(c.accent),
        (Style::Blueprint, Ink::W) => BLUEPRINT_INK,
        (Style::Blueprint, Ink::Y) => BLUEPRINT_Y,
        (Style::Blueprint, Ink::R) => BLUEPRINT_R,
        (_, Ink::R) => RED,
        (st, Ink::G) if st.light() => for_white(c.muted),
        (_, Ink::G) => c.muted,
    }
}

/// 위치만으로 정해지는 0–1 값(프레임과 무관)
fn hash01(x: u32, y: u32) -> f32 {
    let mut h = x.wrapping_mul(0x9E37_79B1) ^ y.wrapping_mul(0x85EB_CA77);
    h ^= h >> 15;
    h = h.wrapping_mul(0x2C1B_3C6D);
    h ^= h >> 12;
    h = h.wrapping_mul(0x297A_2D39);
    h ^= h >> 15;
    h as f32 / u32::MAX as f32
}

fn make_bg(style: Style, (w, h): (u32, u32), theme: &Theme) -> Result<Pixmap> {
    let theme_bg = theme.color.bg;
    if style == Style::Paper {
        if let Some(p) = theme.book.paper.as_deref() {
            return vengine_core::book::load_png_cover(p, (w, h)).ok_or_else(|| {
                Error::Scene(format!(
                    "board 장면: 종이 질감을 읽지 못했다: {}",
                    p.display()
                ))
            });
        }
    }
    let mut bg =
        Pixmap::new(w, h).ok_or_else(|| Error::Scene("board 장면: 크기가 0이다".into()))?;
    match style {
        Style::White => bg.fill(Color::from_rgba8(
            WHITEBOARD_BG[0],
            WHITEBOARD_BG[1],
            WHITEBOARD_BG[2],
            255,
        )),
        Style::Flat => bg.fill(Color::from_rgba8(
            theme_bg[0],
            theme_bg[1],
            theme_bg[2],
            255,
        )),
        Style::Paper => {
            let (cx, cy) = (w as f32 / 2.0, h as f32 / 2.0);
            for (i, p) in bg.data_mut().chunks_exact_mut(4).enumerate() {
                let (x, y) = (i as u32 % w, i as u32 / w);
                let blot = (hash01(x / 9, y / 9) - 0.5) * 7.0
                    + (hash01(x / 3 + 7, y / 3 + 11) - 0.5) * 4.0;
                let fine = (hash01(x, y) - 0.5) * 5.0;
                let d = (((x as f32 - cx) / cx).powi(2) + ((y as f32 - cy) / cy).powi(2)).sqrt();
                let shade = 26.0 * (d - 0.55).max(0.0).powi(2);
                for k in 0..3 {
                    p[k] = (PAPER_BG[k] as f32 + blot + fine - shade).clamp(0.0, 255.0) as u8;
                }
                p[3] = 255;
            }
        }
        Style::News => {
            let s = h as f32 / 1080.0;
            let (top1, top2, bot) = (
                (26.0 * s) as u32,
                (34.0 * s) as u32,
                h.saturating_sub((30.0 * s) as u32),
            );
            let (lw, thin) = ((3.0 * s).max(1.0) as u32, (1.5 * s).max(1.0) as u32);
            let (cx, cy) = (w as f32 / 2.0, h as f32 / 2.0);
            for (i, p) in bg.data_mut().chunks_exact_mut(4).enumerate() {
                let (x, y) = (i as u32 % w, i as u32 / w);
                let n = (hash01(x, y) - 0.5) * 10.0 + (hash01(x / 5, y / 2) - 0.5) * 4.0;
                let rule = (y >= top1 && y < top1 + lw)
                    || (y >= top2 && y < top2 + thin)
                    || (y >= bot && y < bot + thin);
                let d = (((x as f32 - cx) / cx).powi(2) + ((y as f32 - cy) / cy).powi(2)).sqrt();
                let age = 30.0 * (d - 0.6).max(0.0).powi(2);
                let base = if rule { NEWS_RULE } else { NEWS_BG };
                for k in 0..3 {
                    let yellow = if k == 2 { age * 1.6 } else { age * 0.6 };
                    p[k] = (base[k] as f32 + n - yellow).clamp(0.0, 255.0) as u8;
                }
                p[3] = 255;
            }
        }
        Style::Blueprint => {
            let s = h as f32 / 1080.0;
            let (minor, major) = ((36.0 * s).max(4.0) as u32, (180.0 * s).max(20.0) as u32);
            let lw = (1.5 * s).max(1.0) as u32;
            for (i, p) in bg.data_mut().chunks_exact_mut(4).enumerate() {
                let (x, y) = (i as u32 % w, i as u32 / w);
                let on = |m: u32| x % m < lw || y % m < lw;
                let lift = if on(major) {
                    34.0
                } else if on(minor) {
                    14.0
                } else {
                    0.0
                };
                let n = (hash01(x, y) - 0.5) * 6.0;
                for k in 0..3 {
                    p[k] = (BLUEPRINT_BG[k] as f32 + lift + n).clamp(0.0, 255.0) as u8;
                }
                p[3] = 255;
            }
        }
        Style::Chalk => {
            for (i, p) in bg.data_mut().chunks_exact_mut(4).enumerate() {
                let (x, y) = (i as u32 % w, i as u32 / w);
                let n = (hash01(x, y) - 0.5) * 12.0;
                for k in 0..3 {
                    p[k] = (CHALKBOARD_BG[k] as f32 + n).clamp(0.0, 255.0) as u8;
                }
                p[3] = 255;
            }
        }
    }
    Ok(bg)
}

struct Ctx<'a> {
    scene: &'a Scene,
    size: (u32, u32),
    s: f32,
    style: Style,
    theme: &'a Theme,
    te: &'a TextEngine,
    tl: &'a vengine_core::Timeline,
    /// 레이아웃 글자 크기의 하한. 9:16에서 줄여 그린 뒤에도 MIN_PX 이상이 되게 한다.
    min_px: f32,
    /// 사진 파일 경로의 기준 폴더(`base_dir`)
    dir: &'a Path,
}

impl Ctx<'_> {
    fn err(&self, idx: usize, msg: impl std::fmt::Display) -> Error {
        Error::Scene(format!(
            "board 장면 [{}] 항목 {idx}: {msg}",
            self.scene.lines.join(", ")
        ))
    }

    fn parse<T: for<'de> Deserialize<'de>>(&self, idx: usize, ty: &str, v: &Value) -> Result<T> {
        serde_json::from_value(v.clone()).map_err(|e| self.err(idx, format!("{ty}: {e}")))
    }

    /// 항목 px(1080p 기준)를 레이아웃 px로: 화면 배율을 곱하고 하한을 둔다.
    fn layout_px(&self, px: f32) -> f32 {
        (px * self.s).max(self.min_px)
    }

    /// 사용자가 쓴 px가 최소 글자 크기보다 작으면 오류
    fn check_px(&self, idx: usize, px: f32) -> Result<()> {
        if px >= MIN_PX {
            Ok(())
        } else {
            Err(self.err(
                idx,
                format!("px {px}는 {MIN_PX} 이상이어야 한다(1080p 최소 글자 크기)"),
            ))
        }
    }

    /// 본문 text를 (x, y)에 크기 px와 색 color, 최대 폭 max_w로 배치한다. at, dur, until은 시작, 지속 시간, 종료 시각(초)이다.
    fn text_block(
        &self,
        text: &str,
        (x, y): (f32, f32),
        px: f32,
        color: [u8; 4],
        max_w: f32,
        (at, dur, until): (f32, f32, Option<f32>),
    ) -> Result<Block> {
        let px = self.layout_px(px);
        let runs = [Run {
            text: text.to_string(),
            color,
        }];
        let wrapped = self.te.layout(&runs, px, Weight::Bold, max_w.max(px));
        let mut lines = Vec::new();
        for l in wrapped.text().split('\n') {
            let lay = self.te.layout(
                &[Run {
                    text: l.to_string(),
                    color,
                }],
                px,
                Weight::Bold,
                1.0e6,
            );
            let (w, h) = (
                (lay.width + 2.0 * PAD).ceil() as u32,
                (lay.height + 2.0 * PAD).ceil() as u32,
            );
            let mut bitmap = Pixmap::new(w.max(1), h.max(1))
                .ok_or_else(|| Error::Scene("board 장면: 글자 크기가 0이다".into()))?;
            self.te
                .draw(&mut bitmap, &lay, PAD, PAD, Align::Left, 1.0, 0.0);
            lines.push(Line {
                bitmap,
                width: lay.width,
            });
        }
        Ok(Block {
            lines,
            x: x * self.size.0 as f32,
            y: y * self.size.1 as f32,
            px,
            line_h: px * LINE_HEIGHT,
            at,
            dur,
            until,
        })
    }

    fn strokes(
        &self,
        subpaths: Vec<Vec<(f32, f32)>>,
        ink: Ink,
        at: f32,
        dur: f32,
        until: Option<f32>,
    ) -> Prepared {
        let width = if !self.style.light() { 9.0 } else { 7.0 } * self.s;
        Prepared::Stroke(
            Strokes::new(
                subpaths,
                ink_color(self.style, self.theme, ink),
                width,
                at,
                dur,
            ),
            until,
        )
    }

    /// `at`·`until`을 시각으로 풀고 `until`이 `at`보다 늦은지 검사한다.
    fn times(
        &self,
        idx: usize,
        at: &TimeRef,
        until: &Option<TimeRef>,
    ) -> Result<(f32, Option<f32>)> {
        let a = self.tl.resolve(at);
        let u = until.as_ref().map(|u| self.tl.resolve(u));
        match u {
            Some(u) if u <= a => Err(self.err(
                idx,
                format!("until({u:.2}초)은 at({a:.2}초)보다 늦어야 한다"),
            )),
            _ => Ok((a, u)),
        }
    }
}

fn require_dur(c: &Ctx, idx: usize, dur: f32) -> Result<()> {
    if dur > 0.0 {
        Ok(())
    } else {
        Err(c.err(idx, "dur는 0보다 커야 한다"))
    }
}

fn prepare_item(
    c: &Ctx,
    idx: usize,
    v: &Value,
    done: &[Prepared],
    kinds: &[&'static str],
) -> Result<(Prepared, &'static str)> {
    let ty = v
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(|| c.err(idx, "type 필드가 없다"))?;
    let (w, h) = (c.size.0 as f32, c.size.1 as f32);
    match ty {
        "text" => {
            let it: TextItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            c.check_px(idx, it.px)?;
            let color = ink_color(c.style, c.theme, it.ink);
            let (at, until) = c.times(idx, &it.at, &it.until)?;
            let b = c.text_block(&it.text, (it.x, it.y), it.px, color, w * (1.0 - it.x) - 0.05 * w, (at, it.dur, until))?;
            Ok((Prepared::Text(b), "text"))
        }
        "arrow" => {
            let it: ArrowItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            let (a, b) = ((it.from[0] * w, it.from[1] * h), (it.to[0] * w, it.to[1] * h));
            let (at, until) = c.times(idx, &it.at, &it.until)?;
            Ok((c.strokes(arrow_paths(a, b, 34.0 * c.s), it.ink, at, it.dur, until), "arrow"))
        }
        "line" => {
            let spec = line::LineSpec::parse(v).map_err(|e| c.err(idx, e))?;
            Ok((spec.prepare(c, idx, w, h)?, "line"))
        }
        "box" | "circle" => {
            let it: RectItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            let (x, y, rw, rh) = (it.x * w, it.y * h, it.w * w, it.h * h);
            let pts = if ty == "box" { box_path(x, y, rw, rh) } else { ellipse_path(x, y, rw, rh) };
            let (at, until) = c.times(idx, &it.at, &it.until)?;
            Ok((c.strokes(vec![pts], it.ink, at, it.dur, until), if ty == "box" { "box" } else { "circle" }))
        }
        "underline" | "strike" | "cross" => {
            let it: TextMarkItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            let Some(Prepared::Text(t)) = (it.target < idx).then(|| done.get(it.target)).flatten().filter(|_| kinds[it.target] == "text") else {
                return Err(c.err(idx, format!("target {}은 앞에 있는 text 항목이 아니다", it.target)));
            };
            if ty != "underline" {
                use vengine_core::draw::Correction;
                let (mark, kind) = if ty == "cross" { (Correction::Cross, "cross") } else { (Correction::Strike, "strike") };
                let (at, until) = c.times(idx, &it.at, &it.until)?;
                if at < t.at || t.until.is_some_and(|end| at >= end) {
                    return Err(c.err(idx, "교정 기호는 대상 글자가 보이는 동안 시작해야 한다"));
                }
                let until = until.into_iter().chain(t.until).reduce(f32::min);
                let paths = t.lines.iter().enumerate().filter(|(_, l)| l.width > 0.0).flat_map(|(i, l)| {
                    let y = t.y + i as f32 * t.line_h + 0.1 * t.px;
                    mark.paths([t.x, y, l.width, t.px])
                }).collect();
                return Ok((c.strokes(paths, it.ink, at, it.dur, until), kind));
            }
            let width = t.lines.iter().map(|l| l.width).fold(0.0, f32::max);
            let px = t.line_h / LINE_HEIGHT;
            let y = t.y + (t.lines.len() - 1) as f32 * t.line_h + 1.12 * px;
            let (at, until) = c.times(idx, &it.at, &it.until)?;
            Ok((c.strokes(vec![vec![(t.x, y), (t.x + width, y)]], it.ink, at, it.dur, until), "underline"))
        }
        "list" => {
            let it: ListItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            c.check_px(idx, it.px)?;
            if it.items.is_empty() {
                return Err(c.err(idx, "list: items가 비어 있다"));
            }
            if it.step_at.len() != it.items.len() {
                return Err(c.err(idx, format!("list: step_at({}개)가 items({}개)와 개수가 다르다", it.step_at.len(), it.items.len())));
            }
            let px = c.layout_px(it.px);
            let color = ink_color(c.style, c.theme, it.ink);
            let indent = px * 0.9;
            let mut y = it.y * h;
            let mut entries = Vec::new();
            for (text, step) in it.items.iter().zip(&it.step_at) {
                let at = c.tl.resolve(step) + 0.2;
                let max_w = w * (1.0 - it.x) - indent - 0.05 * w;
                let mut b = c.text_block(text, (it.x, 0.0), it.px, color, max_w, (at, it.dur, None))?;
                b.x += indent;
                b.y = y;
                let bullet = (it.x * w + px * 0.25, y + px * LINE_HEIGHT * 0.5, px * 0.14);
                y += b.line_h * b.lines.len() as f32 + 0.2 * px;
                entries.push(Entry { block: b, bullet });
            }
            Ok((Prepared::List { entries, bullet_color: for_style_highlight(c) }, "list"))
        }
        "image" => {
            let it: ImageItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            if it.rights.trim().is_empty() {
                return Err(c.err(idx, "image: rights(사용 근거)가 필요하다"));
            }
            if it.w <= 0.0 || it.h <= 0.0 {
                return Err(c.err(idx, "image: w, h는 0보다 커야 한다"));
            }
            let path = c.dir.join(&it.file);
            if !path.is_file() {
                return Err(c.err(idx, format!("image: file 그림이 없다: {}", path.display())));
            }
            let (bw, bh) = ((it.w * w).round().max(1.0) as u32, (it.h * h).round().max(1.0) as u32);
            let border = if it.frame { (PHOTO_FRAME * c.s).round() as u32 } else { 0 };
            if 2 * border >= bw.min(bh) {
                return Err(c.err(idx, "image: 상자가 액자 테두리보다 작다"));
            }
            let pic = vengine_image::load_fitted(&path, bw - 2 * border, bh - 2 * border, vengine_image::Fit::Cover)
                .map_err(|e| c.err(idx, format!("image: {e}")))?;
            let mut bitmap = Pixmap::new(bw, bh).ok_or_else(|| c.err(idx, "image: 크기가 0이다"))?;
            if border > 0 {
                let ink = ink_color(c.style, c.theme, Ink::W);
                bitmap.fill(Color::from_rgba8(ink[0], ink[1], ink[2], 255));
            }
            bitmap.draw_pixmap(border as i32, border as i32, pic.as_ref(), &PixmapPaint::default(), Transform::identity(), None);
            let (at, until) = c.times(idx, &it.at, &it.until)?;
            let photo = Photo { bitmap, cx: (it.x + it.w / 2.0) * w, cy: (it.y + it.h / 2.0) * h, rotate: it.rotate, at, dur: it.dur, until };
            Ok((Prepared::Photo(photo), "image"))
        }
        "stamp" => {
            let it: StampItem = c.parse(idx, ty, v)?;
            c.check_px(idx, it.px)?;
            if it.text.trim().is_empty() {
                return Err(c.err(idx, "stamp: text가 비어 있다"));
            }
            Ok((Prepared::Stamp(stamp(c, idx, &it)?), "stamp"))
        }
        other => Err(c.err(idx, format!("알 수 없는 type \"{other}\" (text, line, arrow, box, underline, strike, cross, circle, list, image, stamp 중 하나)"))),
    }
}

/// 둥근 사각 테두리 안에 글자를 넣은 도장 비트맵을 만든다.
fn stamp(c: &Ctx, idx: usize, it: &StampItem) -> Result<Stamp> {
    let px = c.layout_px(it.px);
    let color = ink_color(c.style, c.theme, it.ink);
    let lay = c.te.layout(
        &[Run {
            text: it.text.clone(),
            color,
        }],
        px,
        Weight::ExtraBold,
        c.size.0 as f32 * 0.8,
    );
    let line = (STAMP_LINE * c.s).max(2.0);
    let (pad_x, pad_y) = (px * 0.42, px * 0.22);
    let (rw, rh) = (lay.width + 2.0 * pad_x, lay.height + 2.0 * pad_y);
    let (bw, bh) = (
        (rw + 2.0 * line).ceil() as u32,
        (rh + 2.0 * line).ceil() as u32,
    );
    let mut bitmap = Pixmap::new(bw, bh).ok_or_else(|| c.err(idx, "stamp: 크기가 0이다"))?;
    let (ox, oy) = ((bw as f32 - rw) / 2.0, (bh as f32 - rh) / 2.0);
    if let Some(path) = rounded_rect(ox, oy, rw, rh, px * 0.22) {
        let st = Stroke {
            width: line,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        bitmap.stroke_path(&path, &paint(color), &st, Transform::identity(), None);
    }
    let (tx, ty) = (ox + pad_x, oy + pad_y);
    c.te.draw(&mut bitmap, &lay, tx, ty, Align::Left, 1.0, 0.0);
    let (w, h) = (c.size.0 as f32, c.size.1 as f32);
    let (at, until) = c.times(idx, &it.at, &it.until)?;
    Ok(Stamp {
        cx: it.x * w,
        cy: it.y * h,
        rotate: it.rotate,
        at,
        until,
        text_box: (
            tx - bw as f32 / 2.0,
            ty - bh as f32 / 2.0,
            lay.width,
            lay.height,
        ),
        px,
        lines: lay.lines,
        bitmap,
    })
}

/// board 본문 검사: image 항목마다 rights(사용 근거)와 file이 있어야 한다. 장면 번호는 코어가 채운다.
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "board" {
        return Vec::new();
    }
    let mut out: Vec<ValidationError> = body
        .get("camera")
        .map(vengine_core::camera::validate)
        .unwrap_or_default()
        .into_iter()
        .map(|msg| ValidationError::InvalidBody {
            scene: 0,
            kind: kind.to_string(),
            msg,
        })
        .collect();
    let Some(items) = body.get("items").and_then(Value::as_array) else {
        return out;
    };
    let blank = |v: &Value, k: &str| {
        v.get(k)
            .and_then(Value::as_str)
            .is_none_or(|s| s.trim().is_empty())
    };
    for (i, it) in items.iter().enumerate() {
        if it["type"] == "line" {
            if let Err(msg) = line::LineSpec::parse(it) {
                out.push(ValidationError::InvalidBody {
                    scene: 0,
                    kind: kind.to_string(),
                    msg: format!("items[{i}]: {msg}"),
                });
            }
            continue;
        }
        if matches!(
            it.get("type").and_then(Value::as_str),
            Some("strike" | "cross")
        ) {
            let problem = match serde_json::from_value::<TextMarkItem>(it.clone()) {
                Err(e) => Some(e.to_string()),
                Ok(mark) if mark.target >= i || items[mark.target]["type"] != "text" => {
                    Some("target은 앞에 있는 text 항목을 가리켜야 합니다".into())
                }
                Ok(mark) if mark.dur <= 0.0 => Some("dur는 0보다 커야 합니다".into()),
                _ => None,
            };
            if let Some(msg) = problem {
                out.push(ValidationError::InvalidBody {
                    scene: 0,
                    kind: kind.to_string(),
                    msg: format!("items[{i}]: {msg}"),
                });
            }
            continue;
        }
        if it.get("type").and_then(Value::as_str) != Some("image") {
            continue;
        }
        for (field, what) in [("file", "그림 파일 경로"), ("rights", "사용 근거")] {
            if blank(it, field) {
                out.push(ValidationError::InvalidBody {
                    scene: 0,
                    kind: kind.to_string(),
                    msg: format!("items[{i}](image)에 {field}({what})가 필요합니다"),
                });
            }
        }
    }
    out
}

fn for_style_highlight(c: &Ctx) -> [u8; 4] {
    let h = c.theme.color.highlight;
    match c.style {
        Style::Blueprint => BLUEPRINT_R,
        st if st.light() => for_white(h),
        _ => h,
    }
}

impl SceneRenderer for BoardScene {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let lines = self.scene.lines.join(", ");
        let body: Body = serde_json::from_value(self.scene.body.clone())
            .map_err(|e| Error::Scene(format!("board 장면 [{lines}]: {e}")))?;
        let name = body
            .style
            .as_deref()
            .or(ctx.timeline.board_style.as_deref())
            .unwrap_or("whiteboard");
        let style = Style::parse(name).ok_or_else(|| {
            Error::Scene(format!(
                "board 장면 [{lines}]: 알 수 없는 style \"{name}\" ({})",
                STYLES.join(", ")
            ))
        })?;
        let te: Arc<TextEngine> = TextEngine::new(&[
            ctx.theme.font.medium.clone(),
            ctx.theme.font.bold.clone(),
            ctx.theme.font.extrabold.clone(),
        ])
        .map(Arc::new)
        .map_err(|e| Error::Scene(e.to_string()))?;
        let virt = (ctx.size.0 < ctx.size.1).then_some((1920, 1080));
        let camera = Camera::parse_for(body.camera.as_ref(), ctx.timeline, ctx.size.0 < ctx.size.1)
            .map_err(|e| Error::Scene(format!("board 장면 [{lines}]: {e}")))?;
        let pre = camera.as_ref().map_or(1.0, Camera::max_zoom);
        let base = virt.unwrap_or(ctx.size);
        let lay_size = (
            (base.0 as f32 * pre).round() as u32,
            (base.1 as f32 * pre).round() as u32,
        );
        let s = base.0.min(base.1) as f32 / 1080.0 * pre;
        let min_px = match virt {
            Some(v) => MIN_PX / tall_fit(ctx.size, v).0 * pre + 0.01,
            None => MIN_PX * s,
        };
        let c = Ctx {
            scene: &self.scene,
            size: lay_size,
            s,
            style,
            theme: ctx.theme,
            te: &te,
            tl: ctx.timeline,
            min_px,
            dir: ctx.episode_dir,
        };
        let mut items = Vec::new();
        let mut kinds: Vec<&'static str> = Vec::new();
        for (i, v) in body.items.iter().enumerate() {
            let (p, k) = prepare_item(&c, i, v, &items, &kinds)?;
            items.push(p);
            kinds.push(k);
        }
        self.ready = Some(Ready {
            style,
            bg: make_bg(style, ctx.size, ctx.theme)?,
            items,
            virt,
            lay: lay_size,
            camera,
        });
        Ok(())
    }

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let Some(r) = &self.ready else { return };
        if (pm.width(), pm.height()) == (r.bg.width(), r.bg.height()) {
            pm.data_mut().copy_from_slice(r.bg.data());
        } else {
            pm.fill(Color::from_rgba8(
                WHITEBOARD_BG[0],
                WHITEBOARD_BG[1],
                WHITEBOARD_BG[2],
                255,
            ));
        }
        let (lw, lh) = r.lay;
        let Some(mut layer) = Pixmap::new(lw, lh) else {
            return;
        };
        let (k, tx, ty) = screen_fit(r, (pm.width(), pm.height()), ctx.t);
        let to_screen = Transform::from_row(k, 0.0, 0.0, k, tx, ty);
        let needs_fit = r.virt.is_some() || r.camera.is_some();
        let mut any = false;
        let mut shown: Vec<(f32, f32, f32, f32, f32, usize)> = Vec::new();
        let block_box = |b: &Block| {
            let w = b.lines.iter().map(|l| l.width).fold(0.0, f32::max);
            (
                b.x,
                b.y,
                w,
                b.line_h * b.lines.len() as f32,
                b.px,
                b.lines.len(),
            )
        };
        for it in &r.items {
            any |= match it {
                Prepared::Text(b) => {
                    let d = draw_block(&mut layer, b, ctx.t);
                    if d {
                        shown.push(block_box(b));
                    }
                    d
                }
                Prepared::Stroke(s, until) => {
                    s.draw(&mut layer, ctx.t, exit_alpha(ctx.t, *until, EXIT_FADE))
                }
                Prepared::List {
                    entries,
                    bullet_color,
                } => {
                    let mut a = false;
                    for e in entries {
                        a |= draw_bullet(&mut layer, e, *bullet_color, ctx.t);
                        if draw_block(&mut layer, &e.block, ctx.t) {
                            shown.push(block_box(&e.block));
                            a = true;
                        }
                    }
                    a
                }
                Prepared::Photo(p) => {
                    draw_photo(pm, p, to_screen, ctx.t);
                    false
                }
                Prepared::Stamp(st) => {
                    let d = draw_stamp(&mut layer, st, ctx.t);
                    if d {
                        let (ox, oy, w, h) = st.text_box;
                        shown.push((st.cx + ox, st.cy + oy, w, h, st.px, st.lines));
                    }
                    d
                }
            };
        }
        if !any {
            return;
        }
        let (sw, sh) = (pm.width() as f32, pm.height() as f32);
        for (x, y, w, h, px, lines) in shown {
            let (mut x0, mut y0, mut x1, mut y1) =
                (x * k + tx, y * k + ty, (x + w) * k + tx, (y + h) * k + ty);
            if r.camera.is_some() {
                (x0, y0, x1, y1) = (x0.max(0.0), y0.max(0.0), x1.min(sw), y1.min(sh));
                if x1 <= x0 || y1 <= y0 {
                    continue;
                }
            }
            log.push(TextBox {
                frame: ctx.frame,
                x: x0,
                y: y0,
                w: x1 - x0,
                h: y1 - y0,
                px: px * k,
                lines,
                kind: BoxKind::Scene,
            });
        }
        if needs_fit {
            let Some(mut fit) = Pixmap::new(pm.width(), pm.height()) else {
                return;
            };
            let paint = PixmapPaint {
                quality: tiny_skia::FilterQuality::Bicubic,
                ..PixmapPaint::default()
            };
            fit.draw_pixmap(0, 0, layer.as_ref(), &paint, to_screen, None);
            layer = fit;
        }
        if r.style == Style::Chalk {
            chalk_noise(&mut layer);
        }
        pm.draw_pixmap(
            0,
            0,
            layer.as_ref(),
            &PixmapPaint::default(),
            Transform::identity(),
            None,
        );
    }
}

/// 준비 캔버스(구성 × pre) → 화면 변환 (배율, x, y).
/// 카메라가 없으면 가로 화면은 항등, 세로 화면은 `tall_fit`. 카메라가 있으면 구성 상자(화면에 놓인 16:9 판)를 그림으로 보고 `camera::place`로 놓는다. 무대는 화면 폭 전체이고 세로 가운데가 구성 상자 가운데와 같다 (확대율 1이면 카메라가 없을 때와 같은 자리).
fn screen_fit(r: &Ready, frame: (u32, u32), t: f32) -> (f32, f32, f32) {
    let (k0, tx0, ty0) = r.virt.map_or((1.0, 0.0, 0.0), |v| tall_fit(frame, v));
    let base = r.virt.unwrap_or(frame);
    let (cw, ch) = (base.0 as f32 * k0, base.1 as f32 * k0);
    let Some(cam) = &r.camera else {
        return (k0 * base.0 as f32 / r.lay.0 as f32, tx0, ty0);
    };
    let (fw, fh) = (frame.0 as f32, frame.1 as f32);
    let cy = ty0 + ch / 2.0;
    let half = cy.min(fh - cy);
    let view = cam.state(
        t,
        View {
            x: 0.5,
            y: 0.5,
            zoom: 1.0,
        },
    );
    let (z, left, top) = place(view, (cw, ch), (0.0, cy - half, fw, 2.0 * half), 0.0);
    (cw * z / r.lay.0 as f32, left, top)
}

/// 사진: `at`부터 `dur` 동안 나타난다. 가운데 기준으로 회전한다.
fn draw_photo(pm: &mut Pixmap, p: &Photo, to_screen: Transform, t: f32) {
    let a = ease(prog(t, p.at, p.at + p.dur)) * exit_alpha(t, p.until, EXIT_FADE);
    if a <= 0.0 {
        return;
    }
    let (bw, bh) = (p.bitmap.width() as f32, p.bitmap.height() as f32);
    let tr = to_screen
        .pre_translate(p.cx, p.cy)
        .pre_rotate(p.rotate)
        .pre_translate(-bw / 2.0, -bh / 2.0);
    let paint = PixmapPaint {
        opacity: a,
        quality: tiny_skia::FilterQuality::Bilinear,
        ..PixmapPaint::default()
    };
    pm.draw_pixmap(0, 0, p.bitmap.as_ref(), &paint, tr, None);
}

/// 도장: `at`부터 STAMP_POP초 동안 STAMP_FROM배 → 1배로 줄며 나타난다.
fn draw_stamp(layer: &mut Pixmap, st: &Stamp, t: f32) -> bool {
    let u = prog(t, st.at, st.at + STAMP_POP);
    let out = exit_alpha(t, st.until, EXIT_FADE);
    if u <= 0.0 || out <= 0.0 {
        return false;
    }
    let e = 1.0 - (1.0 - u).powi(3);
    let k = STAMP_FROM + (1.0 - STAMP_FROM) * e;
    let (bw, bh) = (st.bitmap.width() as f32, st.bitmap.height() as f32);
    let tr = Transform::from_translate(st.cx, st.cy)
        .pre_rotate(st.rotate)
        .pre_scale(k, k)
        .pre_translate(-bw / 2.0, -bh / 2.0);
    let paint = PixmapPaint {
        opacity: e * out,
        quality: tiny_skia::FilterQuality::Bilinear,
        ..PixmapPaint::default()
    };
    layer.draw_pixmap(0, 0, st.bitmap.as_ref(), &paint, tr, None);
    true
}

/// 분필 질감: 위치 고정 노이즈로 알파를 깎는다.
fn chalk_noise(layer: &mut Pixmap) {
    let w = layer.width();
    for (i, p) in layer.data_mut().chunks_exact_mut(4).enumerate() {
        if p[3] == 0 {
            continue;
        }
        let f = 0.62 + 0.38 * hash01(i as u32 % w, i as u32 / w);
        for c in p.iter_mut() {
            *c = (*c as f32 * f) as u8;
        }
    }
}

/// 줄마다 이어서 왼쪽에서 오른쪽으로 드러낸다.
fn draw_block(layer: &mut Pixmap, b: &Block, t: f32) -> bool {
    let u = ease(prog(t, b.at, b.at + b.dur));
    let alpha = exit_alpha(t, b.until, EXIT_FADE);
    if u <= 0.0 || alpha <= 0.0 {
        return false;
    }
    let paint = PixmapPaint {
        opacity: alpha,
        ..PixmapPaint::default()
    };
    let n = b.lines.len() as f32;
    for (k, line) in b.lines.iter().enumerate() {
        let f = (u * n - k as f32).clamp(0.0, 1.0);
        if f <= 0.0 {
            continue;
        }
        let w = if f >= 1.0 {
            line.bitmap.width()
        } else {
            ((line.width * f + PAD).ceil() as u32).min(line.bitmap.width())
        };
        let Some(rect) = tiny_skia::IntRect::from_xywh(0, 0, w.max(1), line.bitmap.height()) else {
            continue;
        };
        if let Some(part) = line.bitmap.clone_rect(rect) {
            let (x, y) = (b.x - PAD, b.y + k as f32 * b.line_h - PAD);
            layer.draw_pixmap(
                x.round() as i32,
                y.round() as i32,
                part.as_ref(),
                &paint,
                Transform::identity(),
                None,
            );
        }
    }
    true
}

fn draw_bullet(layer: &mut Pixmap, e: &Entry, color: [u8; 4], t: f32) -> bool {
    let u = prog(t, e.block.at - 0.2, e.block.at);
    if u <= 0.0 {
        return false;
    }
    let (x, y, r) = e.bullet;
    let mut pb = PathBuilder::new();
    pb.push_circle(x, y, r * ease(u).max(0.05));
    if let Some(path) = pb.finish() {
        layer.fill_path(
            &path,
            &paint(color),
            FillRule::Winding,
            Transform::identity(),
            None,
        );
    }
    true
}

/// 장면 종류 정의. 레지스트리와 `vengine schema`가 이것을 읽는다.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "board",
    desc: "칠판·화이트보드에 글자·화살표·상자·사진·도장",
    fields: &[
        vengine_core::kind::field(
            "style",
            "\"whiteboard\"|\"chalkboard\"",
            false,
            "판 모양(기본 whiteboard)",
        ),
        vengine_core::kind::field(
            "items",
            "[{type, ...}]",
            false,
            "항목: text line arrow box circle underline strike cross list image stamp",
        ),
        vengine_core::kind::field("camera", "배열", false, "판 좌표(0–1) 키프레임 카메라"),
    ],
    example: r#"{"kind":"board","lines":["n01"],"items":[{"type":"text","text":"가","x":0.1,"y":0.1,"at":"n01.start"}]}"#,
    build: kind_build,
    validate: kind_validate,
};

/// 장면 정의 s에 해당하는 렌더러를 생성한다.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(BoardScene::from_scene(s)?))
}

/// 장면 본문 body의 형식을 검사해 잘못된 필드와 이유를 반환한다.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("board", body)
}
