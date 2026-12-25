mod pages;

use std::sync::Arc;

use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{
    BlendMode, Color, FilterQuality, GradientStop, LinearGradient, Paint, Pixmap, PixmapPaint,
    Point, Rect, SpreadMode, Transform,
};
use vengine_core::camera::{Camera, View, place};
use vengine_core::draw::{Correction, Strokes, mix, rounded_rect};
use vengine_core::effects::{EXIT_FADE, ease, exit_alpha, presence, prog, source_anchor};
use vengine_core::scene::BackgroundCache;
use vengine_core::{
    BoxKind, DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, TextBox, TimeRef, ValidationError,
};
use vengine_text::{Align, Layout, Run, TextEngine, Weight};

type Result<T> = std::result::Result<T, Error>;

/// 무대: 16:9는 화면 아래 이만큼(자막 자리)을 비운다.
const WIDE_RESERVE: f32 = 250.0;
/// 무대: 9:16은 위 이만큼, 자막 가운데(화면 62%) 위로 이만큼을 비운다.
const TALL_TOP: f32 = 140.0;
const TALL_CAPTION_Y: f32 = 0.62;
const TALL_CAPTION_HALF: f32 = 150.0;
/// 페이지와 무대 가장자리 사이 여백(px)
const MARGIN: f32 = 40.0;
/// 무대 위·아래 끝에서 페이지가 책상으로 사라지는 띠(px). 글자 기록은 이 띠 안쪽만 한다.
const EDGE_FADE: f32 = 28.0;
/// 종이: 폭(16:9), 안쪽 여백, 글자 크기
const PAPER_W_WIDE: f32 = 1100.0;
const PAPER_PAD_X: f32 = 72.0;
const PAPER_PAD_Y: f32 = 64.0;
const TITLE_PX: f32 = 50.0;
const META_PX: f32 = 28.0;
const BODY_PX: f32 = 34.0;
const LINE_H: f32 = 1.3;
/// 형광펜 기본 시간(초)과 불투명도(곱하기 섞기)
const HL_DUR: f32 = 0.6;
const HL_ALPHA: f32 = 0.85;
/// 초점 밖 어둡게
const DIM_ALPHA: f32 = 0.62;
const FOCUS_FADE: f32 = 0.4;
/// 인용 패널
const QUOTE_ORIG_PX: f32 = 32.0;
const QUOTE_TRANS_PX: f32 = 42.0;
const QUOTE_ONLY_PX: f32 = 40.0;
const QUOTE_PAD: f32 = 30.0;
const QUOTE_GAP: f32 = 14.0;
const QUOTE_BAR: f32 = 8.0;
const QUOTE_FADE: f32 = 0.35;
const CREDIT_PX: f32 = 32.0;

#[derive(Deserialize)]
struct Body {
    #[serde(default)]
    file: Option<String>,
    #[serde(default)]
    rights: Option<String>,
    #[serde(default)]
    paper: Option<Value>,
    #[serde(default)]
    credit: Option<Value>,
    #[serde(default)]
    focus: Option<Value>,
    #[serde(default)]
    highlight: Option<Value>,
    #[serde(default)]
    quote: Option<Value>,
    #[serde(default)]
    camera: Option<Value>,
    #[serde(default)]
    scroll_blur: bool,
}

#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Paper {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    meta: Option<String>,
    paragraphs: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FocusItem {
    at: TimeRef,
    #[serde(default)]
    until: Option<TimeRef>,
    #[serde(default)]
    x: Option<f32>,
    #[serde(default)]
    y: Option<f32>,
    #[serde(default)]
    w: Option<f32>,
    #[serde(default)]
    h: Option<f32>,
    /// 종이 페이지: 이 문단 줄을 감싸는 구역
    #[serde(default)]
    para: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HighlightItem {
    #[serde(default)]
    style: Option<Correction>,
    at: TimeRef,
    #[serde(default)]
    dur: Option<f32>,
    #[serde(default)]
    until: Option<TimeRef>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    x: Option<f32>,
    #[serde(default)]
    y: Option<f32>,
    #[serde(default)]
    w: Option<f32>,
    #[serde(default)]
    h: Option<f32>,
    #[serde(default)]
    para: Option<usize>,
    #[serde(default)]
    from_char: Option<usize>,
    #[serde(default)]
    to_char: Option<usize>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    nth: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct QuoteItem {
    at: TimeRef,
    #[serde(default)]
    until: Option<TimeRef>,
    original: String,
    #[serde(default)]
    translation: Option<String>,
}

/// 형광펜 대상
#[derive(Debug, Clone, PartialEq)]
enum Target {
    /// 페이지 좌표 구역
    Rect([f32; 4]),
    /// 종이 문단의 글자 범위 [from, to)
    Chars { para: usize, from: usize, to: usize },
}

/// 검사를 통과한 본문
struct Checked {
    scroll_blur: bool,
    paper: Option<Paper>,
    file: Option<String>,
    focus: Vec<(FocusItem, Target)>,
    highlight: Vec<(HighlightItem, Target, Option<[u8; 4]>)>,
    quote: Vec<QuoteItem>,
    credit: Option<String>,
}

fn list<T: for<'de> Deserialize<'de>>(
    v: &Option<Value>,
    name: &str,
    errs: &mut Vec<String>,
) -> Vec<T> {
    let Some(v) = v else { return Vec::new() };
    let Some(arr) = v.as_array() else {
        errs.push(format!("{name}는 배열이어야 합니다"));
        return Vec::new();
    };
    let mut out = Vec::new();
    for (i, it) in arr.iter().enumerate() {
        match serde_json::from_value::<T>(it.clone()) {
            Ok(x) => out.push(x),
            Err(e) => errs.push(format!("{name}[{i}]: {e}")),
        }
    }
    out
}

fn check_rect(name: &str, r: [f32; 4], errs: &mut Vec<String>) {
    let [x, y, w, h] = r;
    if !(r.iter().all(|v| v.is_finite())
        && (0.0..=1.0).contains(&x)
        && (0.0..=1.0).contains(&y)
        && w > 0.0
        && h > 0.0)
    {
        errs.push(format!(
            "{name}: x·y는 0–1, w·h는 0보다 커야 합니다(페이지 좌표)"
        ));
    } else if x + w > 1.0001 || y + h > 1.0001 {
        errs.push(format!(
            "{name}: 구역(x {x} + w {w}, y {y} + h {h})이 페이지(0–1) 밖으로 나갑니다"
        ));
    }
}

/// 문단들에서 `phrase`의 `nth`번째 출현을 (문단, 글자 from, 글자 to)로 찾는다.
fn find_phrase(paras: &[String], phrase: &str, nth: usize) -> Option<(usize, usize, usize)> {
    let mut seen = 0;
    for (pi, p) in paras.iter().enumerate() {
        for (b, _) in p.match_indices(phrase) {
            seen += 1;
            if seen == nth {
                let from = p[..b].chars().count();
                return Some((pi, from, from + phrase.chars().count()));
            }
        }
    }
    None
}

/// 본문 검사. 오류 문장은 필드 이름(`highlight[0].text` 등)으로 시작한다.
fn check(body: &Value) -> std::result::Result<Checked, Vec<String>> {
    let mut errs = Vec::new();
    let b: Body = match serde_json::from_value(body.clone()) {
        Ok(b) => b,
        Err(e) => return Err(vec![format!("본문 형식 오류: {e}")]),
    };
    let file = b.file.clone().filter(|f| !f.trim().is_empty());
    let paper: Option<Paper> = match &b.paper {
        None => None,
        Some(v) => match serde_json::from_value::<Paper>(v.clone()) {
            Ok(p) => {
                if p.paragraphs.is_empty() || p.paragraphs.iter().any(|s| s.trim().is_empty()) {
                    errs.push(
                        "paper.paragraphs: 비어 있지 않은 문단이 하나 이상 있어야 합니다".into(),
                    );
                }
                Some(p)
            }
            Err(e) => {
                errs.push(format!(
                    "paper: {e} (paper는 {{title?, meta?, paragraphs}})"
                ));
                None
            }
        },
    };
    match (&file, &b.paper) {
        (Some(_), Some(_)) => {
            errs.push("file(그림 페이지)과 paper(종이 페이지) 중 하나만 씁니다".into())
        }
        (None, None) => errs.push(
            "페이지가 없습니다: file(그림, rights 필수) 또는 paper({paragraphs})가 필요합니다"
                .into(),
        ),
        (Some(_), None) if b.rights.as_deref().is_none_or(|r| r.trim().is_empty()) => {
            errs.push("file(그림 페이지)을 쓰면 rights(사용 근거)가 필요합니다".into())
        }
        _ => {}
    }
    if b.credit.as_ref().is_some_and(|c| !c.is_string()) {
        errs.push("credit은 문자열이어야 합니다".into());
    }
    let raw_focus: Vec<FocusItem> = list(&b.focus, "focus", &mut errs);
    let mut focus = Vec::new();
    for (i, f) in raw_focus.into_iter().enumerate() {
        let rect = [f.x, f.y, f.w, f.h];
        let target = match (f.para, rect.iter().any(Option::is_some)) {
            (Some(pi), false) => match &paper {
                Some(p) if pi < p.paragraphs.len() => Target::Chars {
                    para: pi,
                    from: 0,
                    to: p.paragraphs[pi].chars().count(),
                },
                Some(p) => {
                    errs.push(format!(
                        "focus[{i}].para {pi}: 문단은 0–{}번입니다",
                        p.paragraphs.len().saturating_sub(1)
                    ));
                    continue;
                }
                None => {
                    errs.push(format!("focus[{i}].para는 paper(종이 페이지)에서만 씁니다. 그림 페이지는 x, y, w, h 구역으로"));
                    continue;
                }
            },
            (None, true) => match rect.iter().copied().collect::<Option<Vec<f32>>>() {
                Some(r) => {
                    check_rect(&format!("focus[{i}]"), [r[0], r[1], r[2], r[3]], &mut errs);
                    Target::Rect([r[0], r[1], r[2], r[3]])
                }
                None => {
                    errs.push(format!("focus[{i}]: 구역은 x, y, w, h가 모두 필요합니다"));
                    continue;
                }
            },
            _ => {
                errs.push(format!(
                    "focus[{i}]: 구역은 x·y·w·h 또는 para(문단 번호) 중 하나로 줍니다"
                ));
                continue;
            }
        };
        focus.push((f, target));
    }
    let raw_hl: Vec<HighlightItem> = list(&b.highlight, "highlight", &mut errs);
    let mut highlight = Vec::new();
    for (i, h) in raw_hl.into_iter().enumerate() {
        let name = format!("highlight[{i}]");
        let color = match h.color.as_deref() {
            None => None,
            Some(c) => match vengine_core::grade::parse_hex(c) {
                Some(c) => Some([c[0], c[1], c[2], 255]),
                None => {
                    errs.push(format!("{name}.color \"{c}\"는 #RRGGBB여야 합니다"));
                    None
                }
            },
        };
        if h.dur.is_some_and(|d| !(d.is_finite() && d > 0.0)) {
            errs.push(format!("{name}.dur는 0보다 커야 합니다"));
        }
        let rect = [h.x, h.y, h.w, h.h];
        let has_rect = rect.iter().any(Option::is_some);
        let forms = [has_rect, h.para.is_some(), h.text.is_some()]
            .iter()
            .filter(|x| **x)
            .count();
        if forms != 1 {
            errs.push(format!(
                "{name}: 대상은 x·y·w·h(구역), para(문단 글자 범위), text(구절) 중 하나만 씁니다"
            ));
            continue;
        }
        let target = if has_rect {
            let Some(r) = rect.iter().copied().collect::<Option<Vec<f32>>>() else {
                errs.push(format!("{name}: 구역은 x, y, w, h가 모두 필요합니다"));
                continue;
            };
            check_rect(&name, [r[0], r[1], r[2], r[3]], &mut errs);
            Target::Rect([r[0], r[1], r[2], r[3]])
        } else {
            let Some(p) = &paper else {
                errs.push(format!("{name}: para·text 형광펜은 paper(종이 페이지)에서만 씁니다. 그림 페이지는 x, y, w, h 구역으로"));
                continue;
            };
            if let Some(pi) = h.para {
                let Some(text) = p.paragraphs.get(pi) else {
                    errs.push(format!(
                        "{name}.para {pi}: 문단은 0–{}번입니다",
                        p.paragraphs.len().saturating_sub(1)
                    ));
                    continue;
                };
                let n = text.chars().count();
                let (from, to) = (h.from_char.unwrap_or(0), h.to_char.unwrap_or(n));
                if from >= to || to > n {
                    errs.push(format!(
                        "{name}: from_char {from} < to_char {to} ≤ 문단 글자 수 {n}이어야 합니다"
                    ));
                    continue;
                }
                Target::Chars { para: pi, from, to }
            } else {
                let phrase = h.text.clone().unwrap_or_default();
                let nth = h.nth.unwrap_or(1).max(1);
                if phrase.trim().is_empty() {
                    errs.push(format!("{name}.text가 비어 있습니다"));
                    continue;
                }
                match find_phrase(&p.paragraphs, &phrase, nth) {
                    Some((para, from, to)) => Target::Chars { para, from, to },
                    None => {
                        errs.push(format!(
                            "{name}.text \"{phrase}\"({nth}번째)를 paper 문단에서 찾지 못했습니다"
                        ));
                        continue;
                    }
                }
            }
        };
        if (h.from_char.is_some() || h.to_char.is_some()) && h.para.is_none() {
            errs.push(format!("{name}: from_char·to_char는 para와 함께 씁니다"));
        }
        highlight.push((h, target, color));
    }
    let quote: Vec<QuoteItem> = list(&b.quote, "quote", &mut errs);
    for (i, q) in quote.iter().enumerate() {
        if q.original.trim().is_empty() {
            errs.push(format!("quote[{i}].original(원문)이 비어 있습니다"));
        }
    }
    if b.scroll_blur
        && b.camera
            .as_ref()
            .and_then(Value::as_array)
            .is_none_or(Vec::is_empty)
    {
        errs.push("scroll_blur에는 camera 키가 필요합니다".into());
    }
    if let Some(c) = &b.camera {
        errs.extend(vengine_core::camera::validate(c));
    }
    if errs.is_empty() {
        let credit = b
            .credit
            .as_ref()
            .and_then(Value::as_str)
            .map(str::to_string)
            .filter(|s| !s.trim().is_empty());
        Ok(Checked {
            scroll_blur: b.scroll_blur,
            paper,
            file,
            focus,
            highlight,
            quote,
            credit,
        })
    } else {
        Err(errs)
    }
}

/// document 본문 검사(장면 번호는 코어가 채운다).
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "document" {
        return Vec::new();
    }
    let result = if body.get("pages").is_some() || body.get("page_layout").is_some() {
        if body.get("scroll_blur").is_some() {
            Err(vec!["scroll_blur는 한 페이지 문서에서만 지원합니다".into()])
        } else {
            pages::check(body).map(|_| ())
        }
    } else {
        check(body).map(|_| ())
    };
    match result {
        Ok(_) => Vec::new(),
        Err(e) => e
            .into_iter()
            .map(|msg| ValidationError::InvalidBody {
                scene: 0,
                kind: kind.to_string(),
                msg,
            })
            .collect(),
    }
}

/// 종이 한 줄(페이지 단위 = 확대율 1의 화면 px)
struct PLine {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    px: f32,
}

/// 종이 한 줄 준비값: (글자, 크기, 굵기, 색, 문단 번호, 문단 안 글자 범위)
type LineSpec = (String, f32, Weight, [u8; 4], Option<usize>, (usize, usize));

/// 형광펜 준비 결과: 페이지 단위 구역들(줄 순서), 시각, 색
struct Mark {
    style: Option<Correction>,
    rects: Vec<[f32; 4]>,
    at: f32,
    dur: f32,
    until: Option<f32>,
    color: [u8; 4],
}

struct Focus {
    rect: [f32; 4],
    at: f32,
    until: Option<f32>,
}

struct Quote {
    original: Layout,
    translation: Option<Layout>,
    at: f32,
    until: Option<f32>,
    /// 패널 상자(화면 px)
    panel: [f32; 4],
}

struct PaperLook {
    paper: [u8; 4],
    rule: [u8; 4],
}

/// 페이지의 배율과 위치, 글자 아래에 그리는 형광펜별 진행률과 불투명도를 비교한다.
#[derive(PartialEq)]
struct PageKey {
    placement: (f32, f32, f32),
    highlights: Vec<(f32, f32)>,
}

struct PageLevel {
    scale: f32,
    image: Pixmap,
    bands: Option<Vec<Rect>>,
}

/// 글자 층 image의 불투명 픽셀 주위에 Bicubic 표본 반경과 반올림 여유를 남기고 겹치는 행을 합친다.
fn text_bands(image: &Pixmap) -> Option<Vec<Rect>> {
    const MARGIN_PX: usize = 3;
    let width = image.width() as usize;
    let height = image.height() as usize;
    let mut bands: Vec<Rect> = Vec::new();
    for (y, row) in image.pixels().chunks_exact(width).enumerate() {
        let inked = |p: &tiny_skia::PremultipliedColorU8| p.alpha() != 0;
        let (Some(first), Some(last)) = (row.iter().position(inked), row.iter().rposition(inked))
        else {
            continue;
        };
        let rect = Rect::from_ltrb(
            first.saturating_sub(MARGIN_PX) as f32,
            y.saturating_sub(MARGIN_PX) as f32,
            (last + 1 + MARGIN_PX).min(width) as f32,
            (y + 1 + MARGIN_PX).min(height) as f32,
        )?;
        if let Some(prev) = bands.last_mut().filter(|b| b.bottom() >= rect.top()) {
            *prev = Rect::from_ltrb(
                prev.left().min(rect.left()),
                prev.top(),
                prev.right().max(rect.right()),
                rect.bottom(),
            )?;
        } else {
            bands.push(rect);
        }
    }
    Some(bands)
}

impl PageLevel {
    /// 페이지 원본 좌표를 유지하며 변환 tr로 화면 pm에 글자 띠 또는 사진 전체를 그린다.
    fn draw(&self, pm: &mut Pixmap, tr: Transform) {
        let Some(bands) = &self.bands else {
            let paint = PixmapPaint {
                quality: FilterQuality::Bicubic,
                ..PixmapPaint::default()
            };
            pm.draw_pixmap(0, 0, self.image.as_ref(), &paint, tr, None);
            return;
        };
        let paint = Paint {
            shader: tiny_skia::Pattern::new(
                self.image.as_ref(),
                SpreadMode::Pad,
                FilterQuality::Bicubic,
                1.,
                Transform::identity(),
            ),
            anti_alias: false,
            ..Paint::default()
        };
        for &rect in bands {
            pm.fill_rect(rect, &paint, tr, None);
        }
    }
}

struct Ready {
    background: Option<BackgroundCache<PageKey>>,
    te: Arc<TextEngine>,
    /// 확대율 1의 페이지 크기(화면 px)
    page: (f32, f32),
    /// 배율별로 준비한 문서 사진 또는 글자 층
    levels: Vec<PageLevel>,
    paper: Option<PaperLook>,
    lines: Vec<PLine>,
    /// 제목 아래 줄(페이지 단위 y)
    rule_y: Option<f32>,
    marks: Vec<Mark>,
    focus: Vec<Focus>,
    quotes: Vec<Quote>,
    credit: Option<Layout>,
    camera: Option<Camera>,
    scroll_blur: bool,
    stage: (f32, f32, f32, f32),
    desk: [u8; 4],
}

pub struct DocumentScene {
    scene: Scene,
    ready: Option<Ready>,
    stage_override: Option<(f32, f32, f32, f32)>,
    pages: Option<pages::Ready>,
}

impl DocumentScene {
    /// 장면 정의 s를 읽어 렌더링에 사용할 객체를 만든다.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(DocumentScene {
            scene: s.clone(),
            ready: None,
            stage_override: None,
            pages: None,
        })
    }

    fn who(&self) -> String {
        format!("document 장면 [{}]", self.scene.lines.join(", "))
    }
}

/// 자막 자리를 비운 무대 (x, y, 폭, 높이)
fn stage(size: (u32, u32)) -> (f32, f32, f32, f32) {
    let (w, h) = (size.0 as f32, size.1 as f32);
    if w < h {
        let bottom = h * TALL_CAPTION_Y - TALL_CAPTION_HALF;
        (0.0, TALL_TOP, w, bottom - TALL_TOP)
    } else {
        (0.0, 0.0, w, h - WIDE_RESERVE)
    }
}

fn luma(c: [u8; 4]) -> f32 {
    (0.2126 * c[0] as f32 + 0.7152 * c[1] as f32 + 0.0722 * c[2] as f32) / 255.0
}

/// 원문 문자열에서 줄바꿈된 줄마다 원문 글자 범위 [시작, 끝)를 구한다.
/// 줄바꿈은 공백을 `\n`으로 바꾸거나 `\n`을 끼워 넣는다(`TextEngine::layout`).
fn line_ranges(orig: &str, wrapped: &str) -> Vec<(usize, usize)> {
    let o: Vec<char> = orig.chars().collect();
    let mut out = Vec::new();
    let (mut i, mut start) = (0usize, 0usize);
    for c in wrapped.chars() {
        if i < o.len() && c == o[i] && c != '\n' {
            i += 1;
        } else if c == '\n' {
            out.push((start, i));
            if i < o.len() && (o[i] == ' ' || o[i] == '\n') {
                i += 1;
            }
            start = i;
        } else {
            i += 1;
        }
    }
    out.push((start, o.len()));
    out
}

fn substr(s: &str, from: usize, to: usize) -> String {
    s.chars().skip(from).take(to.saturating_sub(from)).collect()
}

impl SceneRenderer for DocumentScene {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let who = self.who();
        if self.scene.body.get("pages").is_some() || self.scene.body.get("page_layout").is_some() {
            self.pages = Some(
                pages::Ready::prepare(&self.scene, ctx)
                    .map_err(|e| Error::Scene(format!("{who}: {e}")))?,
            );
            return Ok(());
        }
        let c = check(&self.scene.body)
            .map_err(|e| Error::Scene(format!("{who}: {}", e.join("; "))))?;
        let camera = Camera::parse_for(
            self.scene.body.get("camera"),
            ctx.timeline,
            ctx.size.0 < ctx.size.1,
        )
        .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        let pre = camera.as_ref().map_or(1.0, Camera::max_zoom);
        let mut scales = vec![1.0];
        if pre > 2.5 {
            scales.push(2.0);
        }
        if pre > 1.0 {
            scales.push(pre);
        }
        let theme = ctx.theme;
        let te = Arc::new(
            TextEngine::new(&[
                theme.font.medium.clone(),
                theme.font.bold.clone(),
                theme.font.extrabold.clone(),
            ])
            .map_err(|e| Error::Scene(e.to_string()))?,
        );
        let st = self.stage_override.unwrap_or_else(|| stage(ctx.size));
        let tall = ctx.size.0 < ctx.size.1;
        let tl = ctx.timeline;
        let times =
            |name: String, at: &TimeRef, until: &Option<TimeRef>| -> Result<(f32, Option<f32>)> {
                let a = tl.resolve(at);
                let u = until.as_ref().map(|u| tl.resolve(u));
                match u {
                    Some(u) if u <= a => Err(Error::Scene(format!(
                        "{who}: {name}: until({u:.2}초)은 at({a:.2}초)보다 늦어야 한다"
                    ))),
                    _ => Ok((a, u)),
                }
            };

        let mut lines = Vec::new();
        let mut rule_y = None;
        let mut para_lines: Vec<Vec<(usize, usize, usize)>> = Vec::new();
        let mut look = None;
        let (page, levels) = if let Some(p) = &c.paper {
            let paper_c = mix([253, 252, 248, 255], theme.color.ink, 0.35);
            let title_c = mix(theme.color.bg, [0, 0, 0, 255], 0.35);
            let body_c = [34, 34, 38, 255];
            let meta_c = [96, 96, 104, 255];
            look = Some(PaperLook {
                paper: paper_c,
                rule: title_c,
            });
            let pw = if tall {
                st.2 - 2.0 * MARGIN
            } else {
                PAPER_W_WIDE.min(st.2 - 2.0 * MARGIN)
            };
            let tw = pw - 2.0 * PAPER_PAD_X;
            let mut specs: Vec<LineSpec> = Vec::new();
            let mut y = PAPER_PAD_Y;
            let mut ys = Vec::new();
            let mut push_block = |text: &str,
                                  px: f32,
                                  wt: Weight,
                                  col: [u8; 4],
                                  para: Option<usize>,
                                  y: &mut f32,
                                  gap_after: f32| {
                let lay = te.layout(
                    &[Run {
                        text: text.to_string(),
                        color: col,
                    }],
                    px,
                    wt,
                    tw,
                );
                let ranges = line_ranges(text, lay.text());
                for (k, l) in lay.text().split('\n').enumerate() {
                    ys.push(*y);
                    specs.push((
                        l.to_string(),
                        px,
                        wt,
                        col,
                        para,
                        ranges.get(k).copied().unwrap_or((0, 0)),
                    ));
                    *y += px * LINE_H;
                }
                *y += gap_after;
            };
            if let Some(t) = p.title.as_deref().filter(|s| !s.trim().is_empty()) {
                push_block(
                    t.trim(),
                    TITLE_PX,
                    Weight::ExtraBold,
                    title_c,
                    None,
                    &mut y,
                    10.0,
                );
            }
            if let Some(m) = p.meta.as_deref().filter(|s| !s.trim().is_empty()) {
                push_block(m.trim(), META_PX, Weight::Medium, meta_c, None, &mut y, 0.0);
            }
            if p.title.is_some() || p.meta.is_some() {
                y += 18.0;
                rule_y = Some(y);
                y += 34.0;
            }
            for (pi, para) in p.paragraphs.iter().enumerate() {
                push_block(
                    para,
                    BODY_PX,
                    Weight::Medium,
                    body_c,
                    Some(pi),
                    &mut y,
                    BODY_PX * 0.75,
                );
            }
            let content_h = y - BODY_PX * 0.75 + PAPER_PAD_Y;
            let min_h = (st.3 - 2.0 * MARGIN).min(pw * 1.3);
            let ph = content_h.max(min_h);
            para_lines = vec![Vec::new(); p.paragraphs.len()];
            for (k, (text, px, wt, col, para, range)) in specs.iter().enumerate() {
                let lay = te.layout(
                    &[Run {
                        text: text.clone(),
                        color: *col,
                    }],
                    *px,
                    *wt,
                    1.0e6,
                );
                if let Some(pi) = para {
                    para_lines[*pi].push((lines.len(), range.0, range.1));
                }
                lines.push(PLine {
                    x: PAPER_PAD_X,
                    y: ys[k],
                    w: lay.width,
                    h: lay.height,
                    px: *px,
                });
            }
            let mut levels = Vec::new();
            for &s in &scales {
                let (lw, lh) = ((pw * s).ceil() as u32, (ph * s).ceil() as u32);
                let mut pm = Pixmap::new(lw.max(1), lh.max(1))
                    .ok_or_else(|| Error::Scene(format!("{who}: 페이지 크기가 0이다")))?;
                for (k, (text, px, wt, col, _, _)) in specs.iter().enumerate() {
                    let lay = te.layout(
                        &[Run {
                            text: text.clone(),
                            color: *col,
                        }],
                        px * s,
                        *wt,
                        1.0e6,
                    );
                    te.draw(
                        &mut pm,
                        &lay,
                        lines[k].x * s,
                        lines[k].y * s,
                        Align::Left,
                        1.0,
                        0.0,
                    );
                }
                levels.push(PageLevel {
                    scale: s,
                    bands: text_bands(&pm),
                    image: pm,
                });
            }
            ((pw, ph), levels)
        } else {
            let file = c.file.as_deref().unwrap_or_default();
            let path = ctx.episode_dir.join(file);
            if !path.is_file() {
                return Err(Error::Scene(format!(
                    "{who}: file 그림이 없다: {}",
                    path.display()
                )));
            }
            let probe = vengine_image::load_fitted(&path, 64, 64, vengine_image::Fit::Contain)
                .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
            let aspect = probe.height() as f32 / probe.width() as f32;
            let (bw, bh) = (st.2 - 2.0 * MARGIN, st.3 - 2.0 * MARGIN);
            let (pw, ph) = if tall || bw * aspect <= bh {
                (bw, bw * aspect)
            } else {
                (bh / aspect, bh)
            };
            let mut levels = Vec::new();
            for &s in &scales {
                let pm = vengine_image::load_fitted(
                    &path,
                    (pw * s).round() as u32,
                    (ph * s).round() as u32,
                    vengine_image::Fit::Cover,
                )
                .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
                levels.push(PageLevel {
                    scale: s,
                    bands: None,
                    image: pm,
                });
            }
            ((pw, ph), levels)
        };

        let default_marker = if luma(theme.color.accent) > 0.45 {
            theme.color.accent
        } else {
            [255, 216, 74, 255]
        };
        let mut marks = Vec::new();
        for (i, (h, target, color)) in c.highlight.iter().enumerate() {
            let (at, until) = times(format!("highlight[{i}]"), &h.at, &h.until)?;
            let rects = match target {
                Target::Rect([x, y, w, hh]) => {
                    vec![[x * page.0, y * page.1, w * page.0, hh * page.1]]
                }
                Target::Chars { para, from, to } => {
                    let paper = c.paper.as_ref().ok_or_else(|| {
                        Error::Scene(format!("{who}: highlight[{i}]: paper가 없습니다"))
                    })?;
                    let text = &paper.paragraphs[*para];
                    let mut out = Vec::new();
                    for &(li, s, e) in &para_lines[*para] {
                        let (lo, hi) = ((*from).max(s), (*to).min(e));
                        if lo >= hi {
                            continue;
                        }
                        let l = &lines[li];
                        let width = |a: usize, b: usize| -> f32 {
                            if b <= a {
                                return 0.0;
                            }
                            te.layout(
                                &[Run {
                                    text: substr(text, a, b),
                                    color: [0, 0, 0, 255],
                                }],
                                l.px,
                                Weight::Medium,
                                1.0e6,
                            )
                            .width
                        };
                        let x0 = l.x + width(s, lo);
                        let x1 = l.x + width(s, hi);
                        out.push([x0 - 4.0, l.y + 0.06 * l.px, x1 - x0 + 8.0, 1.2 * l.px]);
                    }
                    out
                }
            };
            let ink = if h.style.is_some() {
                theme.color.highlight
            } else {
                default_marker
            };
            marks.push(Mark {
                style: h.style,
                rects,
                at,
                dur: h.dur.unwrap_or(HL_DUR),
                until,
                color: color.unwrap_or(ink),
            });
        }
        let mut focus = Vec::new();
        for (i, (f, target)) in c.focus.iter().enumerate() {
            let (at, until) = times(format!("focus[{i}]"), &f.at, &f.until)?;
            let rect = match target {
                Target::Rect([x, y, w, h]) => [x * page.0, y * page.1, w * page.0, h * page.1],
                Target::Chars { para, .. } => {
                    let ls: Vec<&PLine> = para_lines[*para]
                        .iter()
                        .map(|(li, _, _)| &lines[*li])
                        .collect();
                    let y0 = ls.first().map_or(0.0, |l| l.y) - 10.0;
                    let y1 = ls.last().map_or(0.0, |l| l.y + l.h) + 10.0;
                    [
                        PAPER_PAD_X - 18.0,
                        y0,
                        page.0 - 2.0 * PAPER_PAD_X + 36.0,
                        y1 - y0,
                    ]
                }
            };
            focus.push(Focus { rect, at, until });
        }
        let mut quotes = Vec::new();
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let panel_w = if tall {
            w - 120.0
        } else {
            1500.0f32.min(w - 240.0)
        };
        let tw = panel_w - 2.0 * QUOTE_PAD - QUOTE_BAR;
        for (i, q) in c.quote.iter().enumerate() {
            let (at, until) = times(format!("quote[{i}]"), &q.at, &q.until)?;
            let tr = q
                .translation
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let (opx, owt) = if tr.is_some() {
                (QUOTE_ORIG_PX, Weight::Medium)
            } else {
                (QUOTE_ONLY_PX, Weight::Bold)
            };
            let original = te.layout(
                &[Run {
                    text: q.original.trim().to_string(),
                    color: theme.color.ink,
                }],
                opx,
                owt,
                tw,
            );
            let translation = tr.map(|t| {
                te.layout(
                    &[Run {
                        text: t.to_string(),
                        color: theme.color.accent,
                    }],
                    QUOTE_TRANS_PX,
                    Weight::Bold,
                    tw,
                )
            });
            let inner =
                original.height + translation.as_ref().map_or(0.0, |t| QUOTE_GAP + t.height);
            let ph = inner + 2.0 * QUOTE_PAD;
            let px0 = (w - panel_w) / 2.0;
            let py0 = if tall {
                h * TALL_CAPTION_Y + TALL_CAPTION_HALF + 10.0
            } else {
                st.1 + st.3 - 24.0 - ph
            };
            quotes.push(Quote {
                original,
                translation,
                at,
                until,
                panel: [px0, py0, panel_w, ph],
            });
        }
        let credit = c.credit.as_deref().map(|s| {
            te.layout(
                &[Run {
                    text: s.to_string(),
                    color: theme.color.ink,
                }],
                CREDIT_PX,
                Weight::Medium,
                w * 0.6,
            )
        });
        self.ready = Some(Ready {
            background: self.stage_override.is_none().then(BackgroundCache::default),
            te,
            page,
            levels,
            paper: look,
            lines,
            rule_y,
            marks,
            focus,
            quotes,
            credit,
            camera,
            scroll_blur: c.scroll_blur,
            stage: st,
            desk: theme.color.bg,
        });
        Ok(())
    }

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        if let Some(pages) = &self.pages {
            pages.draw(pm, ctx, log);
            return;
        }
        let Some(r) = &self.ready else {
            pm.fill(Color::BLACK);
            return;
        };
        Self::draw_page(r, pm, ctx, log);
    }
}

impl DocumentScene {
    /// 준비된 문서 r을 ctx의 현재 시각에 맞춰 pm에 그리고 글자 영역을 log에 기록한다.
    fn draw_page(r: &Ready, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let d = r.desk;
        let t = ctx.t;
        let rest = View {
            x: 0.5,
            y: 0.0,
            zoom: 1.0,
        };
        let view = r.camera.as_ref().map_or(rest, |c| c.state(t, rest));
        let (z, left, top) = place(view, r.page, r.stage, MARGIN);
        let to_screen = |x: f32, y: f32| (left + x * z, top + y * z);
        let (pw, ph) = (r.page.0 * z, r.page.1 * z);

        let highlights = || r.marks.iter().filter(|m| m.style.is_none());
        let draw_highlights = |pm: &mut Pixmap| {
            for m in highlights() {
                draw_mark(pm, m, t, &to_screen, z);
            }
        };
        let paint_page = |pm: &mut Pixmap| {
            for (k, a) in [(18.0, 0.06), (10.0, 0.09), (4.0, 0.14)] {
                fill(
                    pm,
                    [left - k * 0.5, top + k * 0.6, pw + k, ph + k * 0.4],
                    [0, 0, 0, 255],
                    a,
                    BlendMode::SourceOver,
                );
            }
            if let Some(look) = &r.paper {
                fill(
                    pm,
                    [left, top, pw, ph],
                    look.paper,
                    1.0,
                    BlendMode::SourceOver,
                );
                if let Some(ry) = r.rule_y {
                    let (x0, y0) = to_screen(PAPER_PAD_X, ry);
                    fill(
                        pm,
                        [
                            x0,
                            y0,
                            (r.page.0 - 2.0 * PAPER_PAD_X) * z,
                            (3.0 * z).max(2.0),
                        ],
                        look.rule,
                        1.0,
                        BlendMode::SourceOver,
                    );
                }
            }
            let Some(level) = r
                .levels
                .iter()
                .find(|level| level.scale >= z - 1e-3)
                .or(r.levels.last())
            else {
                return;
            };
            let k = z / level.scale;
            let tr = Transform::from_row(k, 0.0, 0.0, k, left, top);
            if r.paper.is_some() {
                draw_highlights(pm);
            }
            level.draw(pm, tr);
        };
        if let Some(background) = &r.background {
            let key = PageKey {
                placement: (z, left, top),
                highlights: if r.paper.is_some() {
                    highlights().map(|m| mark_state(m, t)).collect()
                } else {
                    Vec::new()
                },
            };
            background.draw(pm, key, |pm| {
                pm.fill(Color::from_rgba8(d[0], d[1], d[2], 255));
                paint_page(pm);
            });
        } else {
            paint_page(pm);
        }
        if r.paper.is_none() {
            draw_highlights(pm);
        }

        for m in &r.marks {
            if let Some(style) = m.style {
                let a = exit_alpha(t, m.until, EXIT_FADE);
                if t <= m.at || a <= 0.0 || m.rects.is_empty() {
                    continue;
                }
                let paths = m
                    .rects
                    .iter()
                    .flat_map(|&[x, y, w, h]| {
                        let (x, y) = to_screen(x, y);
                        style.paths([x, y, w * z, h * z])
                    })
                    .collect();
                let width = (m.rects[0][3] * 0.09).clamp(2.0, 7.0) * z;
                Strokes::new(paths, m.color, width, m.at, m.dur).draw(pm, t, a);
            }
        }

        if r.scroll_blur
            && let Some(camera) = &r.camera
        {
            let position = |time| place(camera.state(time, rest), r.page, r.stage, MARGIN);
            let radius = scroll_radius(t, ctx.span, position);
            if radius > 0 {
                blur_rows(pm, radius);
            }
        }

        let active = r
            .focus
            .iter()
            .map(|f| (f, presence(t, f.at, FOCUS_FADE, f.until, EXIT_FADE)))
            .filter(|(_, a)| *a > 0.0)
            .max_by(|a, b| a.0.at.total_cmp(&b.0.at));
        let mut focus_rect: Option<[f32; 4]> = None;
        if let Some((f, a)) = active {
            let (x0, y0) = to_screen(f.rect[0], f.rect[1]);
            let (x1, y1) = (x0 + f.rect[2] * z, y0 + f.rect[3] * z);
            let (px0, py0, px1, py1) = (left, top, left + pw, top + ph);
            let (fx0, fy0, fx1, fy1) = (
                x0.clamp(px0, px1),
                y0.clamp(py0, py1),
                x1.clamp(px0, px1),
                y1.clamp(py0, py1),
            );
            let dim = DIM_ALPHA * a;
            let k = [0, 0, 0, 255];
            fill(pm, [px0, py0, pw, fy0 - py0], k, dim, BlendMode::SourceOver);
            fill(pm, [px0, fy1, pw, py1 - fy1], k, dim, BlendMode::SourceOver);
            fill(
                pm,
                [px0, fy0, fx0 - px0, fy1 - fy0],
                k,
                dim,
                BlendMode::SourceOver,
            );
            fill(
                pm,
                [fx1, fy0, px1 - fx1, fy1 - fy0],
                k,
                dim,
                BlendMode::SourceOver,
            );
            if a >= 0.5 {
                focus_rect = Some([x0, y0, x1 - x0, y1 - y0]);
            }
        }

        let (sx, sy, sw, sh) = r.stage;
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        fill(pm, [0.0, 0.0, w, sy], d, 1.0, BlendMode::SourceOver);
        fill(
            pm,
            [0.0, sy + sh, w, h - sy - sh],
            d,
            1.0,
            BlendMode::SourceOver,
        );
        if top < sy + EDGE_FADE {
            edge_fade(pm, d, sx, sw, sy + EDGE_FADE, sy);
        }
        if top + ph > sy + sh - EDGE_FADE {
            edge_fade(pm, d, sx, sw, sy + sh - EDGE_FADE, sy + sh);
        }

        let mut panels: Vec<[f32; 4]> = Vec::new();
        let mut quote_boxes = Vec::new();
        for q in &r.quotes {
            let a = presence(t, q.at, QUOTE_FADE, q.until, EXIT_FADE);
            if a <= 0.0 {
                continue;
            }
            let rise = 14.0 * (1.0 - ease(prog(t, q.at, q.at + QUOTE_FADE)));
            let [x, y, pw_, ph_] = q.panel;
            let y = y + rise;
            panels.push([x, y, pw_, ph_]);
            if let Some(path) = rounded_rect(x, y, pw_, ph_, 18.0) {
                let pc = mix(d, [0, 0, 0, 255], 0.38);
                let mut p = Paint::default();
                p.set_color_rgba8(pc[0], pc[1], pc[2], (255.0 * a) as u8);
                p.anti_alias = true;
                pm.fill_path(
                    &path,
                    &p,
                    tiny_skia::FillRule::Winding,
                    Transform::identity(),
                    None,
                );
            }
            let acc = ctx.theme.color.accent;
            fill(
                pm,
                [
                    x + QUOTE_PAD * 0.6,
                    y + QUOTE_PAD,
                    QUOTE_BAR,
                    ph_ - 2.0 * QUOTE_PAD,
                ],
                acc,
                a,
                BlendMode::SourceOver,
            );
            let tx = x + QUOTE_PAD + QUOTE_BAR + 10.0;
            let mut ty = y + QUOTE_PAD;
            quote_boxes.push(r.te.draw(pm, &q.original, tx, ty, Align::Left, a, 0.0));
            ty += q.original.height + QUOTE_GAP;
            if let Some(tl) = &q.translation {
                quote_boxes.push(r.te.draw(pm, tl, tx, ty, Align::Left, a, 0.0));
            }
        }

        let (vy0, vy1) = (sy + EDGE_FADE, sy + sh - EDGE_FADE);
        let hits = |a: [f32; 4], b: [f32; 4]| {
            a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
        };
        for l in &r.lines {
            let (x0, y0) = to_screen(l.x, l.y);
            let (x1, y1) = (x0 + l.w * z, y0 + l.h * z);
            let (cx0, cy0, cx1, cy1) = (x0.max(sx), y0.max(vy0), x1.min(sx + sw), y1.min(vy1));
            if cx1 <= cx0 || cy1 <= cy0 {
                continue;
            }
            let b = [cx0, cy0, cx1 - cx0, cy1 - cy0];
            if panels.iter().any(|p| hits(*p, b)) || focus_rect.is_some_and(|f| !hits(f, b)) {
                continue;
            }
            log.push(TextBox {
                frame: ctx.frame,
                x: b[0],
                y: b[1],
                w: b[2],
                h: b[3],
                px: l.px * z,
                lines: 1,
                kind: BoxKind::Scene,
            });
        }
        log.extend(quote_boxes);

        if let Some(c) = &r.credit {
            let (x, y, right) = source_anchor(ctx.size, c.height);
            log.push(r.te.draw_credit(
                pm,
                c,
                x,
                y,
                if right { Align::Right } else { Align::Left },
                1.0,
            ));
        }
    }
}

/// 시각 t초에서 형광펜 m의 진행률과 불투명도를 구한다.
fn mark_state(m: &Mark, t: f32) -> (f32, f32) {
    (
        ease(prog(t, m.at, m.at + m.dur)),
        exit_alpha(t, m.until, EXIT_FADE),
    )
}

/// 시각 t초의 형광펜 m을 좌표 변환 to_screen과 배율 z에 맞춰 pm에 그린다.
fn draw_mark(
    pm: &mut Pixmap,
    m: &Mark,
    t: f32,
    to_screen: &dyn Fn(f32, f32) -> (f32, f32),
    z: f32,
) {
    let (u, a) = mark_state(m, t);
    if u <= 0.0 || a <= 0.0 {
        return;
    }
    let total: f32 = m.rects.iter().map(|r| r[2]).sum();
    let mut left = u * total;
    for r in &m.rects {
        if left <= 0.0 {
            break;
        }
        let wv = r[2].min(left);
        left -= wv;
        let (x, y) = to_screen(r[0], r[1]);
        let Some(path) = rounded_rect(x, y, wv * z, r[3] * z, 6.0 * z) else {
            continue;
        };
        let mut p = Paint::default();
        p.set_color_rgba8(
            m.color[0],
            m.color[1],
            m.color[2],
            (255.0 * HL_ALPHA * a) as u8,
        );
        p.blend_mode = BlendMode::Multiply;
        p.anti_alias = true;
        pm.fill_path(
            &path,
            &p,
            tiny_skia::FillRule::Winding,
            Transform::identity(),
            None,
        );
    }
}

fn fill(pm: &mut Pixmap, r: [f32; 4], c: [u8; 4], alpha: f32, blend: BlendMode) {
    if r[2] <= 0.0 || r[3] <= 0.0 || alpha <= 0.0 {
        return;
    }
    if let Some(rect) = Rect::from_xywh(r[0], r[1], r[2], r[3]) {
        let mut p = Paint::default();
        p.set_color_rgba8(
            c[0],
            c[1],
            c[2],
            (255.0 * alpha.clamp(0.0, 1.0)).round() as u8,
        );
        p.blend_mode = blend;
        pm.fill_rect(rect, &p, Transform::identity(), None);
    }
}

/// 시각 t와 장면 범위 span에서 화면 배치 position을 양쪽으로 표본화해 세로 이동의 반경을 정한다.
fn scroll_radius(t: f32, span: (f32, f32), position: impl Fn(f32) -> (f32, f32, f32)) -> usize {
    const HALF_SHUTTER_SECONDS: f32 = 1.0 / 120.0;
    const MAX_RADIUS_PX: usize = 8;
    if t - HALF_SHUTTER_SECONDS < span.0 || t + HALF_SHUTTER_SECONDS >= span.1 {
        return 0;
    }
    let (z0, x0, y0) = position(t - HALF_SHUTTER_SECONDS);
    let (z1, x1, y1) = position(t + HALF_SHUTTER_SECONDS);
    if z0 != z1 || (x0 - x1).abs() > 0.5 {
        return 0;
    }
    (((y1 - y0).abs() * 0.5) as usize).min(MAX_RADIUS_PX)
}

/// pm의 세로 방향으로 반경 radius 픽셀을 평균한다. 양 끝은 가장자리 행을 연장한다.
fn blur_rows(pm: &mut Pixmap, radius: usize) {
    let stride = pm.width() as usize * 4;
    let height = pm.height() as usize;
    let source = pm.data().to_vec();
    let row = |index: usize| {
        let start = index.min(height - 1) * stride;
        &source[start..start + stride]
    };
    let count = (radius * 2 + 1) as u16;
    let mut sums = vec![0u16; stride];
    for i in 0..=radius * 2 {
        for (sum, &value) in sums.iter_mut().zip(row(i.saturating_sub(radius))) {
            *sum += u16::from(value);
        }
    }
    for (y, dst) in pm.data_mut().chunks_exact_mut(stride).enumerate() {
        let add = row(y + radius + 1);
        let remove = row(y.saturating_sub(radius));
        for i in 0..stride {
            dst[i] = ((sums[i] + count / 2) / count) as u8;
            sums[i] = sums[i] + u16::from(add[i]) - u16::from(remove[i]);
        }
    }
}

/// y_from(투명) → y_to(책상색) 세로 그라데이션 띠
fn edge_fade(pm: &mut Pixmap, c: [u8; 4], x: f32, w: f32, y_from: f32, y_to: f32) {
    let stops = vec![
        GradientStop::new(0.0, Color::from_rgba8(c[0], c[1], c[2], 0)),
        GradientStop::new(1.0, Color::from_rgba8(c[0], c[1], c[2], 255)),
    ];
    let Some(shader) = LinearGradient::new(
        Point::from_xy(0.0, y_from),
        Point::from_xy(0.0, y_to),
        stops,
        SpreadMode::Pad,
        Transform::identity(),
    ) else {
        return;
    };
    let paint = Paint {
        shader,
        ..Paint::default()
    };
    if let Some(rect) = Rect::from_xywh(x, y_from.min(y_to), w, (y_to - y_from).abs()) {
        pm.fill_rect(rect, &paint, Transform::identity(), None);
    }
}

/// 장면 종류 정의. 레지스트리와 `vengine schema`가 이것을 읽는다.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "document",
    desc: "문서 페이지(그림 또는 종이)에 초점·형광펜·인용",
    fields: &[
        vengine_core::kind::field(
            "pages",
            "[{file?, rights?, paper?, focus?, highlight?, at?, dur?}]",
            false,
            "비교하거나 순서대로 넘길 여러 페이지",
        ),
        vengine_core::kind::field(
            "page_layout",
            r#""compare"|"turn""#,
            false,
            "compare는 두 장, turn은 두 장 이상과 전환 시각",
        ),
        vengine_core::kind::field("file", "경로", false, "그림 페이지. paper와 둘 중 하나"),
        vengine_core::kind::field("rights", "문자열", false, "file이면 필수"),
        vengine_core::kind::field(
            "paper",
            "{title?, meta?, paragraphs}",
            false,
            "종이 페이지. file과 둘 중 하나",
        ),
        vengine_core::kind::field("credit", "문자열", false, "출처 글자"),
        vengine_core::kind::field("focus", "배열", false, "구역 밖을 어둡게"),
        vengine_core::kind::field(
            "highlight",
            "배열",
            false,
            "형광펜 또는 style: strike, cross, underline",
        ),
        vengine_core::kind::field(
            "quote",
            "[{at, until?, original, translation?}]",
            false,
            "원문 + 번역 패널",
        ),
        vengine_core::kind::field(
            "scroll_blur",
            "bool",
            false,
            "한 페이지에서 빠른 세로 카메라 이동만 흐리게 한다. 기본값은 false다.",
        ),
        vengine_core::kind::field("camera", "배열", false, "페이지 좌표 키프레임 카메라"),
    ],
    example: r#"{"kind":"document","lines":["n01"],"paper":{"paragraphs":["가나다"]}}"#,
    build: kind_build,
    validate: kind_validate,
};

/// 장면 정의 s에 해당하는 렌더러를 생성한다.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(DocumentScene::from_scene(s)?))
}

/// 장면 본문 body의 형식을 검사해 잘못된 필드와 이유를 반환한다.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("document", body)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 화면 밖 글자, 반투명 가장자리와 소수점 이동에서도 전체 보간과 같은 픽셀을 만드는지 확인한다.
    #[test]
    fn bands_match_full_page() {
        let mut image = Pixmap::new(131, 103).unwrap();
        assert!(text_bands(&image).unwrap().is_empty());
        for (x, y) in [(0, 0), (30, 20), (34, 24), (100, 50), (130, 102)] {
            image.data_mut()[(y * 131 + x) * 4..][..4].copy_from_slice(&[45, 12, 78, 137]);
        }
        let level = PageLevel {
            scale: 1.,
            bands: text_bands(&image),
            image,
        };
        assert_eq!(level.bands.as_ref().unwrap().len(), 4);
        for scale in [0.125, 0.51, 0.83, 1., 1.37, 2.] {
            for shift in [-31.5, -0.35, 0., 0.5, 5.1] {
                let tr = Transform::from_row(scale, 0., 0., scale, shift, shift);
                let mut pm = Pixmap::new(150, 118).unwrap();
                pm.fill(Color::from_rgba8(177, 143, 208, 230));
                let mut expected = pm.clone();
                let paint = PixmapPaint {
                    quality: FilterQuality::Bicubic,
                    ..PixmapPaint::default()
                };
                expected.draw_pixmap(0, 0, level.image.as_ref(), &paint, tr, None);
                level.draw(&mut pm, tr);
                assert!(pm.data() == expected.data(), "{scale} {shift}");
            }
        }
    }

    /// 정지·확대·장면 경계에서 흐림이 꺼지고 빠른 세로 이동은 반경 상한을 따르는지 확인한다.
    #[test]
    fn scroll_blur_uses_local_motion() {
        let span = (1., 3.);
        let fast = |t: f32| (1., 0., t * 3000.);
        assert_eq!(scroll_radius(1., span, fast), 0);
        assert_eq!(scroll_radius(2., span, fast), 8);
        assert_eq!(scroll_radius(2., span, |_| (1., 5., 10.)), 0);
        assert_eq!(scroll_radius(2., span, |t| (t, 0., t * 1000.)), 0);
        assert_eq!(scroll_radius(2., span, |t| (1., t * 500., t * 1000.)), 0);
        assert_eq!(scroll_radius(2., span, |t| (1., 0., -t * 300.)), 2);
    }

    /// 세로 평균에서 옆 열은 섞이지 않고 반투명 색과 경계 행을 보존하는지 검사한다.
    #[test]
    fn scroll_blur_keeps_columns_separate() {
        let mut pm = Pixmap::new(2, 4).unwrap();
        pm.data_mut()[..4].copy_from_slice(&[60, 90, 0, 120]);
        blur_rows(&mut pm, 1);
        assert_eq!(&pm.data()[..4], &[40, 60, 0, 80]);
        assert_eq!(&pm.data()[8..12], &[20, 30, 0, 40]);
        assert!(
            pm.data()[4..8]
                .iter()
                .chain(&pm.data()[12..])
                .all(|b| *b == 0)
        );
    }

    /// 여러 페이지나 카메라 없는 문서에는 스크롤 효과를 지정할 수 없다.
    #[test]
    fn scroll_blur_requires_camera() {
        let mut body = serde_json::json!({"paper":{"paragraphs":["본문"]},"scroll_blur":true});
        assert!(!validate_body("document", &body).is_empty());
        body["camera"] = serde_json::json!([{"at":0,"zoom":1.5,"y":0.5,"dur":1.0}]);
        assert!(validate_body("document", &body).is_empty());
        body["pages"] = serde_json::json!([]);
        assert!(validate_body("document",&body).iter().any(|error|matches!(error, ValidationError::InvalidBody{msg,..} if msg.contains("scroll_blur"))));
    }

    #[test]
    fn line_ranges_follow_wrapping() {
        assert_eq!(
            line_ranges("가나 다라 마바", "가나 다라\n마바"),
            vec![(0, 5), (6, 8)]
        );
        assert_eq!(line_ranges("가나다라", "가나\n다라"), vec![(0, 2), (2, 4)]);
        assert_eq!(line_ranges("가나", "가나"), vec![(0, 2)]);
    }

    #[test]
    fn phrase_is_found_by_char_index() {
        let p = vec!["첫 문단".to_string(), "둘째 문단의 구절과 구절".to_string()];
        assert_eq!(find_phrase(&p, "구절", 1), Some((1, 7, 9)));
        assert_eq!(find_phrase(&p, "구절", 2), Some((1, 11, 13)));
        assert_eq!(find_phrase(&p, "없음", 1), None);
    }
}
