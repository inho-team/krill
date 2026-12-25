use serde_json::{Map, Value};
use tiny_skia::{Color, FillRule, FilterQuality, Paint, Pixmap, PixmapPaint, Rect, Transform};
use vengine_core::draw::{rounded_rect, solid_paint};
use vengine_core::effects::{ease, prog};
use vengine_core::{
    DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, TextBox, TimeRef, ValidationError,
};
use vengine_text::{Align, Layout, Run, TextEngine, Weight};

type Result<T> = std::result::Result<T, Error>;

/// 패널에 넣을 수 있는 장면 종류
pub const KINDS: [&str; 8] = [
    "image", "chart", "map", "board", "card", "document", "flow", "footage",
];
/// 패널 안에 둘 수 없는 필드(장면 단위 기능)
const FORBIDDEN: [&str; 6] = [
    "transition",
    "overlays",
    "cuts",
    "signature",
    "lines",
    "panels",
];
/// 패널 사이 간격(px)과 구분선 두께
const GAP: f32 = 12.0;
const DIVIDER_W: f32 = 4.0;
/// 9:16 위 영역 끝과 아래 영역 시작(자막 띠 1056–1344를 비운다)
const TALL_A_END: f32 = 1040.0;
const TALL_B_START: f32 = 1360.0;
/// 패널 이름표
const LABEL_PX: f32 = 36.0;
const LABEL_PAD: f32 = 20.0;
/// 등장 시간(초)과 미끄러져 들어오는 거리(px)
const ENTER: f32 = 0.45;
const SLIDE: f32 = 36.0;
/// 16:9 자막 띠 위쪽 경계(화면 높이 비율). 글자 배치 종류의 글자는 이 위에만 놓인다.
const SAFE_WIDE: f32 = 0.78;
/// 출처(credit) 글자 크기
const CREDIT_PX: f32 = 30.0;
/// 출력 프레임 1080p 기준 최소 글자 크기(QA 기준). 하위 장면에 출력 프레임 비율로 알린다.
pub const MIN_TEXT_PX: f32 = 28.0;

/// 하위 장면 렌더러를 만드는 함수(레지스트리 `build`). 준비 때 화면 모양에 맞춰 다시 만들 수 있게 들고 있는다.
pub type Builder = vengine_core::kind::SceneBuilder;
/// 하위 장면 본문 검사(레지스트리 `validate_body`)
pub type Check<'a> = &'a dyn Fn(&str, &Value) -> Vec<ValidationError>;

/// 패널 자리 (x, y, 폭, 높이) 목록. `layout`은 "row" | "grid".
pub fn rects(size: (u32, u32), n: usize, layout: &str) -> Vec<(f32, f32, f32, f32)> {
    let (w, h) = (size.0 as f32, size.1 as f32);
    let grid = layout == "grid";
    let cols = |z: (f32, f32, f32, f32), k: usize| -> Vec<(f32, f32, f32, f32)> {
        let cw = (z.2 - GAP * (k as f32 - 1.0)) / k as f32;
        (0..k)
            .map(|i| (z.0 + i as f32 * (cw + GAP), z.1, cw, z.3))
            .collect()
    };
    let rows = |z: (f32, f32, f32, f32), k: usize| -> Vec<(f32, f32, f32, f32)> {
        let rh = (z.3 - GAP * (k as f32 - 1.0)) / k as f32;
        (0..k)
            .map(|i| (z.0, z.1 + i as f32 * (rh + GAP), z.2, rh))
            .collect()
    };
    if n == 0 {
        return Vec::new();
    }
    if w >= h {
        let full = (0.0, 0.0, w, h);
        if !grid || n <= 2 {
            return cols(full, n);
        }
        let rh = (h * SAFE_WIDE - GAP) / 2.0;
        let top = n.div_ceil(2);
        let mut out = cols((0.0, 0.0, w, rh), top);
        out.extend(cols((0.0, rh + GAP, w, rh), n - top));
        return out;
    }
    let a = (0.0, 0.0, w, TALL_A_END);
    let b = (0.0, TALL_B_START, w, h - TALL_B_START);
    let top = n.div_ceil(2);
    let bottom = n - top;
    let split = if grid { cols } else { rows };
    if n == 1 {
        return vec![a];
    }
    if grid && n == 2 {
        return cols(a, 2);
    }
    let mut out = split(a, top);
    if bottom > 0 {
        out.extend(split(b, bottom));
    }
    out
}

/// 패널 하나의 원본: 하위 장면과 이름표·등장 시각
struct PanelSpec {
    scene: Scene,
    label: Option<String>,
    at: Option<TimeRef>,
    /// image·map·footage의 `credit`은 패널이 직접 그린다(패널 오른쪽 위)
    credit: Option<String>,
}

/// 패널을 가득 채우는 종류(사진·지도·영상). 나머지는 글자 배치가 있는 종류로, 자막 띠를 피한 캔버스에 그린다.
fn full_bleed(kind: &str) -> bool {
    matches!(kind, "image" | "map" | "footage")
}

/// 높이 `hc` 캔버스에서 하위 장면이 글자를 놓는 위쪽 영역 높이(`bleed_height`의 역)
fn text_height(kind: &str, hc: f32) -> f32 {
    match kind {
        "document" => (hc - 250.0).max(hc * 0.5),
        "card" => (hc - 260.0).max(hc * 0.5),
        "chart" | "board" | "flow" => hc * SAFE_WIDE,
        _ => hc,
    }
}

/// 글자 영역 높이 `hv`를 얻으려면 하위 장면 캔버스가 얼마나 높아야 하는지.
/// 하위 장면은 자기 화면 아래쪽을 자막 자리로 비우므로(16:9 기준), 그만큼 더 높게 그리고 아래는 잘라 낸다.
fn bleed_height(kind: &str, hv: f32) -> f32 {
    match kind {
        "document" => hv + 250.0,
        "card" => hv + 260.0,
        "chart" | "board" | "flow" => hv / SAFE_WIDE,
        _ => hv,
    }
}

fn layout_of(body: &Value) -> String {
    body.get("layout")
        .and_then(Value::as_str)
        .unwrap_or("row")
        .to_string()
}

/// 부모 장면 본문의 `panels`를 하위 장면으로 푼다(부모 문장을 쓰고 kind·label·at은 뺀다).
fn specs(parent: &Scene) -> std::result::Result<Vec<PanelSpec>, String> {
    let arr = parent
        .body
        .get("panels")
        .and_then(Value::as_array)
        .ok_or("panels 배열이 없습니다")?;
    let mut out = Vec::new();
    for (i, v) in arr.iter().enumerate() {
        let obj = v
            .as_object()
            .ok_or(format!("panels[{i}]는 객체여야 합니다"))?;
        let kind = obj
            .get("kind")
            .and_then(Value::as_str)
            .ok_or(format!("panels[{i}].kind가 없습니다"))?
            .to_string();
        let label = match obj.get("label") {
            None => None,
            Some(Value::String(s)) => Some(s.clone()).filter(|s| !s.trim().is_empty()),
            Some(_) => return Err(format!("panels[{i}].label은 문자열이어야 합니다")),
        };
        let at = match obj.get("at") {
            None => None,
            Some(x) => Some(
                serde_json::from_value::<TimeRef>(x.clone())
                    .map_err(|e| format!("panels[{i}].at: {e}"))?,
            ),
        };
        let mut body: Map<String, Value> = obj.clone();
        for k in ["kind", "label", "at"] {
            body.remove(k);
        }
        let credit = if full_bleed(&kind) {
            body.remove("credit")
                .and_then(|v| v.as_str().map(str::to_string))
                .filter(|s| !s.trim().is_empty())
        } else {
            None
        };
        out.push(PanelSpec {
            scene: Scene {
                kind,
                lines: parent.lines.clone(),
                signature: false,
                screen: None,
                body: Value::Object(body),
            },
            label,
            at,
            credit,
        });
    }
    Ok(out)
}

/// 부모 장면의 패널들을 하위 장면(Scene)으로 푼다.
pub fn child_scenes(parent: &Scene) -> std::result::Result<Vec<Scene>, String> {
    specs(parent).map(|v| v.into_iter().map(|p| p.scene).collect())
}

/// panels 본문 검사: 개수·layout·divider, 패널마다 kind·금지 필드·image와 footage의 rights, 그리고 하위 장면 본문 검사(`child`).
pub fn validate_body(kind: &str, body: &Value, child: Check) -> Vec<ValidationError> {
    if kind != "panels" {
        return Vec::new();
    }
    let err = |msg: String| ValidationError::InvalidBody {
        scene: 0,
        kind: kind.to_string(),
        msg,
    };
    let mut out = Vec::new();
    let layout = layout_of(body);
    if layout != "row" && layout != "grid" {
        out.push(err(format!(
            "layout \"{layout}\"는 row|grid 가운데 하나여야 합니다"
        )));
    }
    if body.get("divider").is_some_and(|d| !d.is_boolean()) {
        out.push(err("divider는 true|false여야 합니다".into()));
    }
    let Some(arr) = body.get("panels").and_then(Value::as_array) else {
        out.push(err("panels 배열(2–4개)이 필요합니다".into()));
        return out;
    };
    if !(2..=4).contains(&arr.len()) {
        out.push(err(format!(
            "panels는 2–4개여야 합니다(지금 {}개)",
            arr.len()
        )));
    }
    for (i, v) in arr.iter().enumerate() {
        let Some(obj) = v.as_object() else {
            out.push(err(format!("panels[{i}]는 객체여야 합니다")));
            continue;
        };
        let Some(k) = obj.get("kind").and_then(Value::as_str) else {
            out.push(err(format!(
                "panels[{i}].kind가 없습니다({} 가운데 하나)",
                KINDS.join("|")
            )));
            continue;
        };
        if !KINDS.contains(&k) {
            out.push(err(format!(
                "panels[{i}].kind \"{k}\"는 패널에 넣을 수 없습니다({} 가운데 하나)",
                KINDS.join("|")
            )));
            continue;
        }
        let place = format!("panels[{i}]({k})");
        for f in FORBIDDEN {
            if obj.contains_key(f) {
                out.push(err(format!(
                    "{place}: {f}는 패널 안에 둘 수 없습니다(장면 단위로 둡니다)"
                )));
            }
        }
        if obj.get("label").is_some_and(|l| !l.is_string()) {
            out.push(err(format!("{place}.label은 문자열이어야 합니다")));
        }
        if let Some(a) = obj.get("at") {
            if let Err(e) = serde_json::from_value::<TimeRef>(a.clone()) {
                out.push(err(format!("{place}.at: {e}")));
            }
        }
        if matches!(k, "image" | "footage")
            && obj
                .get("rights")
                .and_then(Value::as_str)
                .is_none_or(|s| s.trim().is_empty())
        {
            out.push(err(format!(
                "{place}: {k}에는 rights(사용 근거)가 필요합니다"
            )));
        }
        if k == "footage"
            && obj
                .get("clip_audio")
                .and_then(|a| a.get("use"))
                .and_then(Value::as_bool)
                == Some(true)
        {
            out.push(err(format!(
                "{place}: 영상 패널에서는 clip_audio.use를 켤 수 없습니다"
            )));
        }
        let mut b = obj.clone();
        for f in ["kind", "label", "at"] {
            b.remove(f);
        }
        for e in child(k, &Value::Object(b)) {
            let msg = match e {
                ValidationError::InvalidBody { msg, .. } => msg,
                other => other.to_string(),
            };
            out.push(err(format!("{place}: {msg}")));
        }
    }
    out
}

struct Panel {
    renderer: Box<dyn SceneRenderer>,
    scene: Scene,
    kind: String,
    label: Option<String>,
    at: Option<TimeRef>,
    credit: Option<String>,
}

struct Placed {
    /// 패널 자리(정수 픽셀)
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    /// 하위 장면 캔버스 자리(화면 좌표)와 크기. 패널 밖은 잘라 낸다.
    cx: i32,
    cy: i32,
    cw: u32,
    ch: u32,
    at: Option<f32>,
    label: Option<Layout>,
    credit: Option<Layout>,
}

pub struct PanelsScene {
    panels: Vec<Panel>,
    build: Builder,
    layout: String,
    divider: bool,
    placed: Vec<Placed>,
    te: Option<TextEngine>,
}

impl PanelsScene {
    /// 패널마다 `build`로 하위 장면 렌더러를 만든다.
    pub fn from_scene(scene: &Scene, build: Builder) -> Result<Self> {
        let who = format!("panels 장면 [{}]", scene.lines.join(", "));
        let specs = specs(scene).map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        if !(2..=4).contains(&specs.len()) {
            return Err(Error::Scene(format!(
                "{who}: panels는 2–4개여야 한다(지금 {}개)",
                specs.len()
            )));
        }
        let mut panels = Vec::new();
        for (i, s) in specs.into_iter().enumerate() {
            if !KINDS.contains(&s.scene.kind.as_str()) {
                return Err(Error::Scene(format!(
                    "{who}: panels[{i}].kind {}는 패널에 넣을 수 없다",
                    s.scene.kind
                )));
            }
            let renderer =
                build(&s.scene).map_err(|e| Error::Scene(format!("{who}: panels[{i}]: {e}")))?;
            panels.push(Panel {
                renderer,
                kind: s.scene.kind.clone(),
                scene: s.scene,
                label: s.label,
                at: s.at,
                credit: s.credit,
            });
        }
        Ok(PanelsScene {
            panels,
            build,
            layout: layout_of(&scene.body),
            divider: scene
                .body
                .get("divider")
                .and_then(Value::as_bool)
                .unwrap_or(true),
            placed: Vec::new(),
            te: None,
        })
    }

    fn alpha(p: &Placed, t: f32) -> f32 {
        p.at.map_or(1.0, |a| prog(t, a, a + ENTER))
    }
}

fn paint_a(c: [u8; 4], a: f32) -> Paint<'static> {
    solid_paint([
        c[0],
        c[1],
        c[2],
        (c[3] as f32 * a.clamp(0.0, 1.0)).round() as u8,
    ])
}

impl SceneRenderer for PanelsScene {
    fn failure(&self) -> Option<String> {
        self.panels.iter().find_map(|p| p.renderer.failure())
    }

    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let mut rs = rects(ctx.size, self.panels.len(), &self.layout);
        let theme = ctx.theme;
        let wide = ctx.size.0 >= ctx.size.1;
        if !wide
            && rs.len() == 2
            && self.layout == "row"
            && full_bleed(&self.panels[0].kind)
            && !full_bleed(&self.panels[1].kind)
        {
            rs.swap(0, 1);
        }
        let safe_bottom = if wide {
            ctx.size.1 as f32 * SAFE_WIDE
        } else {
            f32::MAX
        };
        let te = if self
            .panels
            .iter()
            .any(|p| p.label.is_some() || p.credit.is_some())
        {
            Some(
                TextEngine::new(&[
                    theme.font.medium.clone(),
                    theme.font.bold.clone(),
                    theme.font.extrabold.clone(),
                ])
                .map_err(|e| Error::Scene(e.to_string()))?,
            )
        } else {
            None
        };
        self.placed.clear();
        let n = self.panels.len();
        for (i, (p, r)) in self.panels.iter_mut().zip(rs).enumerate() {
            let (x, y) = (r.0.round() as i32, r.1.round() as i32);
            let (w, h) = (
                ((r.0 + r.2).round() as i32 - x).max(1) as u32,
                ((r.1 + r.3).round() as i32 - y).max(1) as u32,
            );
            let label = match (&te, &p.label) {
                (Some(te), Some(s)) => Some(te.layout(
                    &[Run {
                        text: s.clone(),
                        color: theme.color.ink,
                    }],
                    LABEL_PX,
                    Weight::ExtraBold,
                    (w as f32 * 0.55 - 2.0 * LABEL_PAD).max(120.0),
                )),
                _ => None,
            };
            let credit = match (&te, &p.credit) {
                (Some(te), Some(s)) => Some(te.layout(
                    &[Run {
                        text: s.clone(),
                        color: theme.color.ink,
                    }],
                    CREDIT_PX,
                    Weight::Medium,
                    (w as f32 * 0.4).max(160.0),
                )),
                _ => None,
            };
            let (cx, cy, cw, ch) = if full_bleed(&p.kind) {
                (x, y, w, h)
            } else {
                let strip = label
                    .as_ref()
                    .map_or(0.0, |l| LABEL_PAD + l.height + 18.0 + 8.0);
                let top = y as f32 + strip;
                let bottom = (y + h as i32) as f32;
                let hv = (bottom.min(safe_bottom) - top).max(80.0);
                let mut hc = bleed_height(&p.kind, hv);
                let narrow = (w as f32) < hv && (!wide || p.kind == "chart");
                if narrow {
                    hc = hv;
                } else {
                    hc = hc.min(w as f32);
                }
                let text_h = if narrow { hc } else { text_height(&p.kind, hc) };
                let room = (bottom.min(safe_bottom) - top - text_h).max(0.0);
                let cy = top + room / 2.0;
                (x, cy.round() as i32, w, hc.round().max(1.0) as u32)
            };
            let sub = PrepareCtx {
                size: (cw, ch),
                theme,
                timeline: ctx.timeline,
                episode_dir: ctx.episode_dir,
            };
            if wide && p.kind == "map" && cw < ch && p.scene.body.get("globe_center").is_none() {
                let mut sc = p.scene.clone();
                if let Some(o) = sc.body.as_object_mut() {
                    o.insert(
                        "globe_center".into(),
                        serde_json::json!([0.5, SAFE_WIDE as f64 / 2.0]),
                    );
                }
                p.renderer = (self.build)(&sc)
                    .map_err(|e| Error::Scene(format!("panels[{i}]({}): {e}", p.kind)))?;
            }
            p.renderer
                .set_min_text_px(MIN_TEXT_PX * ctx.size.0.min(ctx.size.1) as f32 / 1080.0);
            let hint = if !wide && self.layout == "row" && n >= 3 {
                " — 9:16에서 3–4칸은 layout \"grid\"가 칸이 더 크다"
            } else {
                ""
            };
            p.renderer
                .prepare(&sub)
                .map_err(|e| Error::Scene(format!("panels[{i}]({}): {e}{hint}", p.kind)))?;
            self.placed.push(Placed {
                x,
                y,
                w,
                h,
                cx,
                cy,
                cw,
                ch,
                at: p.at.as_ref().map(|a| ctx.timeline.resolve(a)),
                label,
                credit,
            });
        }
        self.te = te;
        Ok(())
    }

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let c = &ctx.theme.color;
        pm.fill(Color::from_rgba8(c.bg[0], c.bg[1], c.bg[2], 255));
        let id = Transform::identity();
        for (p, pl) in self.panels.iter().zip(&self.placed) {
            let a = Self::alpha(pl, ctx.t);
            if a <= 0.0 {
                if let Some(r) = rounded_rect(
                    pl.x as f32 + 6.0,
                    pl.y as f32 + 6.0,
                    pl.w as f32 - 12.0,
                    pl.h as f32 - 12.0,
                    10.0,
                ) {
                    pm.stroke_path(
                        &r,
                        &paint_a(c.ink, 0.10),
                        &tiny_skia::Stroke {
                            width: 2.0,
                            ..Default::default()
                        },
                        id,
                        None,
                    );
                }
                continue;
            }
            let Some(mut off) = Pixmap::new(pl.cw, pl.ch) else {
                continue;
            };
            let sub = DrawCtx {
                t: ctx.t,
                frame: ctx.frame,
                span: ctx.span,
                size: (pl.cw, pl.ch),
                theme: ctx.theme,
                timeline: ctx.timeline,
            };
            let mut boxes = Vec::new();
            p.renderer.draw_logged(&mut off, &sub, &mut boxes);
            let dy = ((1.0 - ease(a)) * SLIDE).round() as i32;
            let (ox, oy) = (pl.cx, pl.cy + dy);
            let overflow = dy != 0 || pl.cy + pl.ch as i32 > pl.y + pl.h as i32 || pl.cy < pl.y;
            let clip = overflow
                .then(|| {
                    let mut m = tiny_skia::Mask::new(pm.width(), pm.height())?;
                    let r = Rect::from_xywh(pl.x as f32, pl.y as f32, pl.w as f32, pl.h as f32)?;
                    m.fill_path(
                        &tiny_skia::PathBuilder::from_rect(r),
                        FillRule::Winding,
                        false,
                        id,
                    );
                    Some(m)
                })
                .flatten();
            let paint = PixmapPaint {
                opacity: a,
                quality: FilterQuality::Nearest,
                ..PixmapPaint::default()
            };
            pm.draw_pixmap(ox, oy, off.as_ref(), &paint, id, clip.as_ref());
            let (x0, y0, x1, y1) = (
                pl.x as f32,
                pl.y as f32,
                (pl.x + pl.w as i32) as f32,
                (pl.y + pl.h as i32) as f32,
            );
            for mut b in boxes {
                b.x += ox as f32;
                b.y += oy as f32;
                let (bx0, by0) = (b.x.max(x0), b.y.max(y0));
                let (bx1, by1) = ((b.x + b.w).min(x1), (b.y + b.h).min(y1));
                if bx1 <= bx0 || by1 <= by0 {
                    continue;
                }
                b.x = bx0;
                b.y = by0;
                b.w = bx1 - bx0;
                b.h = by1 - by0;
                log.push(b);
            }
        }
        if self.divider {
            for (i, a) in self.placed.iter().enumerate() {
                if Self::alpha(a, ctx.t) <= 0.0 {
                    continue;
                }
                for b in &self.placed[i + 1..] {
                    let ba = Self::alpha(b, ctx.t);
                    if ba <= 0.0 {
                        continue;
                    }
                    let (ax1, ay1) = (a.x + a.w as i32, a.y + a.h as i32);
                    let (bx1, by1) = (b.x + b.w as i32, b.y + b.h as i32);
                    let near = |g: i32| (0..=(GAP as i32 + 2)).contains(&g);
                    let line = if near(b.x - ax1) {
                        let (s, e) = (a.y.max(b.y), ay1.min(by1));
                        (e > s).then(|| {
                            Rect::from_xywh(
                                (ax1 + b.x) as f32 / 2.0 - DIVIDER_W / 2.0,
                                s as f32,
                                DIVIDER_W,
                                (e - s) as f32,
                            )
                        })
                    } else if near(b.y - ay1) {
                        let (s, e) = (a.x.max(b.x), ax1.min(bx1));
                        (e > s).then(|| {
                            Rect::from_xywh(
                                s as f32,
                                (ay1 + b.y) as f32 / 2.0 - DIVIDER_W / 2.0,
                                (e - s) as f32,
                                DIVIDER_W,
                            )
                        })
                    } else {
                        None
                    };
                    if let Some(Some(r)) = line {
                        pm.fill_rect(r, &paint_a(c.ink, 0.85 * ba), id, None);
                    }
                }
            }
        }
        if let Some(te) = &self.te {
            for pl in &self.placed {
                let a = Self::alpha(pl, ctx.t);
                let Some(l) = &pl.label else { continue };
                if a <= 0.0 {
                    continue;
                }
                let la = prog(
                    ctx.t,
                    pl.at.unwrap_or(f32::MIN) + 0.15,
                    pl.at.unwrap_or(f32::MIN) + ENTER + 0.15,
                )
                .max(if pl.at.is_none() { 1.0 } else { 0.0 });
                let la = la * a;
                if la <= 0.0 {
                    continue;
                }
                let (x, y) = (pl.x as f32 + LABEL_PAD, pl.y as f32 + LABEL_PAD);
                let (pw, ph) = (l.width + 44.0, l.height + 18.0);
                if let Some(r) = rounded_rect(x, y, pw, ph, 10.0) {
                    pm.fill_path(&r, &paint_a(c.bg, 0.82 * la), FillRule::Winding, id, None);
                }
                if let Some(r) = Rect::from_xywh(x, y + 8.0, 8.0, ph - 16.0) {
                    pm.fill_rect(r, &paint_a(c.accent, la), id, None);
                }
                log.push(te.draw(pm, l, x + 26.0, y + 9.0, Align::Left, la, 0.0));
            }
            for pl in &self.placed {
                let a = Self::alpha(pl, ctx.t);
                let Some(l) = &pl.credit else { continue };
                if a <= 0.0 {
                    continue;
                }
                let (x, y) = ((pl.x + pl.w as i32) as f32 - 28.0, pl.y as f32 + 28.0);
                log.push(te.draw_credit(pm, l, x, y, Align::Right, a));
            }
        }
    }
}

/// 장면 종류 정의. 레지스트리와 `vengine schema`가 이것을 읽는다.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "panels",
    desc: "2–4칸 분할 화면(칸마다 하위 장면 본문)",
    fields: &[
        vengine_core::kind::field(
            "panels",
            "[{kind, label?, at?, ...본문}]",
            true,
            "칸 2–4개. kind는 image chart map board card document flow footage",
        ),
        vengine_core::kind::field("layout", "\"row\"|\"grid\"", false, "배치(기본 row)"),
        vengine_core::kind::field("divider", "불리언", false, "칸 사이 구분선(기본 true)"),
    ],
    example: r#"{"kind":"panels","lines":["n01"],"panels":[{"kind":"card","heading":"가"},{"kind":"card","heading":"나"}]}"#,
    build: kind_build,
    validate: kind_validate,
};

fn kind_build(
    s: &Scene,
    build: &vengine_core::kind::SceneBuilder,
) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(PanelsScene::from_scene(s, build.clone())?))
}

fn kind_validate(
    body: &serde_json::Value,
    child: vengine_core::BodyCheck<'_>,
) -> Vec<ValidationError> {
    validate_body("panels", body, child)
}
