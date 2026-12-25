use std::sync::Arc;

use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{
    FillRule, FilterQuality, LineCap, LineJoin, Paint, PathBuilder, Pattern, Pixmap, PixmapPaint,
    SpreadMode, Stroke, StrokeDash, Transform,
};
use vengine_core::draw::{mix, rounded_rect, solid_paint, with_alpha};
use vengine_core::effects::{EXIT_FADE, ease, ease_out_back, presence, prog};
use vengine_core::{
    DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, TextBox, TimeRef, ValidationError,
};
use vengine_text::{Align, Layout, Run, TextEngine, Weight};

type Result<T> = std::result::Result<T, Error>;

/// 엔진이 그리는 아이콘 이름
pub const ICONS: [&str; 10] = [
    "person", "building", "factory", "money", "document", "globe", "ship", "oil", "chip", "bank",
];

/// 글자 크기
const LABEL_PX: f32 = 34.0;
const EDGE_PX: f32 = 30.0;
const HEADING_PX: f32 = 56.0;
/// 노드 원 반지름(기본, 최소)
const R_WIDE: f32 = 62.0;
const R_TALL: f32 = 58.0;
const R_MIN: f32 = 34.0;
/// 원과 아래 라벨 사이
const LABEL_GAP: f32 = 12.0;
/// 원과 오른쪽 라벨 사이(9:16 한 줄 1–2개일 때)
const SIDE_GAP: f32 = 18.0;
/// 무대. 1920×1080·1080×1920 기준 값을 화면 크기 비율로 쓴다(패널 안처럼 작은 화면에서도 같은 비율).
/// 16:9: 좌우 80/1840, 위 70(제목 없을 때), 아래 끝 820(자막 띠 위).
#[derive(Clone, Copy)]
struct Stage {
    x0: f32,
    x1: f32,
    /// 16:9 무대 아래 끝
    bottom: f32,
    /// 9:16 위 영역 끝, 아래 영역, 자막 띠
    a_end: f32,
    b: (f32, f32),
    band: (f32, f32),
    /// 기본 반지름(짧은 변 1080 기준 비율)
    r0: f32,
}

impl Stage {
    fn new((w, h): (u32, u32)) -> Stage {
        let (w, h) = (w as f32, h as f32);
        let k = w.min(h) / 1080.0;
        if w < h {
            Stage {
                x0: w * 40.0 / 1080.0,
                x1: w * 1040.0 / 1080.0,
                bottom: h,
                a_end: h * 1040.0 / 1920.0,
                b: (h * 1360.0 / 1920.0, h * 1840.0 / 1920.0),
                band: (h * 1048.0 / 1920.0, h * 1352.0 / 1920.0),
                r0: (R_TALL * k).max(R_MIN),
            }
        } else {
            Stage {
                x0: w * 80.0 / 1920.0,
                x1: w * 1840.0 / 1920.0,
                bottom: h * 820.0 / 1080.0,
                a_end: h,
                b: (h, h),
                band: (h, h),
                r0: (R_WIDE * k).max(R_MIN),
            }
        }
    }

    /// 제목이 없을 때 무대 위 끝
    fn top((w, h): (u32, u32)) -> f32 {
        if w < h {
            h as f32 * 140.0 / 1920.0
        } else {
            h as f32 * 70.0 / 1080.0
        }
    }
}
/// 노드 최대 수
const MAX_NODES: usize = 16;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NodeJson {
    id: String,
    #[serde(default)]
    label: String,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    image: Option<String>,
    #[serde(default)]
    rights: Option<String>,
    #[serde(default)]
    x: Option<f32>,
    #[serde(default)]
    y: Option<f32>,
    #[serde(default)]
    rank: Option<u32>,
    #[serde(default)]
    at: Option<TimeRef>,
}

fn default_dur() -> f32 {
    0.6
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EdgeJson {
    from: String,
    to: String,
    #[serde(default)]
    label: Option<String>,
    #[serde(default)]
    style: Option<String>,
    #[serde(default)]
    at: Option<TimeRef>,
    #[serde(default = "default_dur")]
    dur: f32,
    #[serde(default)]
    value: Option<f64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HiObj {
    id: String,
    #[serde(default)]
    at: Option<TimeRef>,
    #[serde(default)]
    until: Option<TimeRef>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum HiJson {
    Id(String),
    Obj(HiObj),
}

impl HiJson {
    fn id(&self) -> &str {
        match self {
            HiJson::Id(s) => s,
            HiJson::Obj(o) => &o.id,
        }
    }
}

#[derive(Deserialize)]
struct Body {
    nodes: Vec<NodeJson>,
    #[serde(default)]
    edges: Vec<EdgeJson>,
    #[serde(default)]
    highlight: Vec<HiJson>,
    #[serde(default)]
    heading: Option<String>,
    #[serde(default)]
    bidirectional: bool,
}

fn blank(s: Option<&str>) -> bool {
    s.is_none_or(|x| x.trim().is_empty())
}

/// 본문 형식·값 검사. 오류는 사람이 읽는 문장 목록.
fn check(v: &Value) -> std::result::Result<Body, Vec<String>> {
    let b: Body =
        serde_json::from_value(v.clone()).map_err(|e| vec![format!("본문 형식 오류: {e}")])?;
    let mut out = Vec::new();
    out.extend(vengine_backdrop::validate(v));
    if b.nodes.is_empty() {
        out.push("nodes가 비어 있습니다(노드 1개 이상)".to_string());
    }
    if b.nodes.len() > MAX_NODES {
        out.push(format!(
            "nodes가 {}개입니다. {MAX_NODES}개 이하로 둡니다",
            b.nodes.len()
        ));
    }
    let mut ids: Vec<&str> = Vec::new();
    for (i, n) in b.nodes.iter().enumerate() {
        let place = format!("nodes[{i}]");
        if n.id.trim().is_empty() {
            out.push(format!("{place}.id가 비어 있습니다"));
        } else if ids.contains(&n.id.as_str()) {
            out.push(format!("{place}: 노드 id {}가 겹칩니다", n.id));
        }
        ids.push(&n.id);
        if let Some(ic) = &n.icon {
            if !ICONS.contains(&ic.as_str()) {
                out.push(format!(
                    "{place}.icon \"{ic}\"는 {} 가운데 하나여야 합니다",
                    ICONS.join("|")
                ));
            }
            if n.image.is_some() {
                out.push(format!("{place}: icon과 image 중 하나만 둡니다"));
            }
        }
        if let Some(img) = &n.image {
            if img.trim().is_empty() {
                out.push(format!("{place}.image가 비어 있습니다"));
            }
            if blank(n.rights.as_deref()) {
                out.push(format!("{place}: image에는 rights(사용 근거)가 필요합니다"));
            }
        }
        for (k, v) in [("x", n.x), ("y", n.y)] {
            if let Some(v) = v {
                if !(0.0..=1.0).contains(&v) {
                    out.push(format!("{place}.{k} {v}는 0–1 범위여야 합니다"));
                }
            }
        }
        if n.x.is_some() != n.y.is_some() {
            out.push(format!("{place}: x·y는 함께 줍니다"));
        }
    }
    let manual = b
        .nodes
        .iter()
        .filter(|n| n.x.is_some() && n.y.is_some())
        .count();
    if manual > 0 && manual < b.nodes.len() {
        out.push("x·y는 모든 노드에 주거나(직접 배치) 모두 뺍니다(자동 배치)".to_string());
    }
    if b.bidirectional
        && (b.nodes.len() != 2
            || b.edges.len() != 2
            || b.edges[0].from != b.edges[1].to
            || b.edges[0].to != b.edges[1].from
            || b.edges.iter().any(|e| e.value.is_some()))
    {
        out.push(
            "bidirectional에는 노드 두 개와 방향이 서로 반대인 화살표 두 개가 필요합니다".into(),
        );
    }
    let weighted = b.edges.iter().any(|e| e.value.is_some());
    for (i, e) in b.edges.iter().enumerate() {
        let place = format!("edges[{i}]");
        for (k, id) in [("from", &e.from), ("to", &e.to)] {
            if !ids.contains(&id.as_str()) {
                out.push(format!("{place}.{k}: 노드 id {id}가 nodes에 없습니다"));
            }
        }
        if e.from == e.to {
            out.push(format!("{place}: from과 to가 같습니다"));
        }
        if let Some(s) = &e.style {
            if s != "solid" && s != "dashed" {
                out.push(format!(
                    "{place}.style \"{s}\"는 solid|dashed 가운데 하나여야 합니다"
                ));
            }
        }
        if weighted
            && (!e.value.is_some_and(|v| v.is_finite() && v > 0.0)
                || e.style.as_deref() == Some("dashed"))
        {
            out.push(format!("{place}: 양을 표시하는 모든 간선에는 양수 value가 필요하고 style은 solid여야 합니다"));
        }
        if !(e.dur > 0.0 && e.dur <= 10.0) {
            out.push(format!(
                "{place}.dur {}는 0보다 크고 10 이하여야 합니다",
                e.dur
            ));
        }
    }
    for (i, h) in b.highlight.iter().enumerate() {
        if !ids.contains(&h.id()) {
            out.push(format!(
                "highlight[{i}]: 노드 id {}가 nodes에 없습니다",
                h.id()
            ));
        }
    }
    if out.is_empty() { Ok(b) } else { Err(out) }
}

/// flow 본문 검사(레지스트리 `validate_body` 훅). 장면 번호는 코어가 채운다.
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "flow" {
        return Vec::new();
    }
    match check(body) {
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

/// 간선 방향으로 단계(0부터)를 매긴다. `rank`가 있으면 그 값. 순환은 노드 수만큼만 돌고 멈춘다.
fn ranks(b: &Body) -> Vec<usize> {
    let n = b.nodes.len();
    let idx = |id: &str| b.nodes.iter().position(|x| x.id == id);
    if b.bidirectional && b.nodes.iter().all(|n| n.rank.is_none()) {
        return vec![0, 1];
    }
    let mut r: Vec<usize> = b
        .nodes
        .iter()
        .map(|x| x.rank.unwrap_or(0) as usize)
        .collect();
    for _ in 0..n {
        let mut changed = false;
        for e in &b.edges {
            let (Some(a), Some(z)) = (idx(&e.from), idx(&e.to)) else {
                continue;
            };
            if b.nodes[z].rank.is_none() && r[z] < r[a] + 1 {
                r[z] = r[a] + 1;
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    let mut used: Vec<usize> = r.clone();
    used.sort_unstable();
    used.dedup();
    r.iter()
        .map(|v| used.iter().position(|u| u == v).unwrap_or(0))
        .collect()
}

/// 노드 라벨 자리
#[derive(Clone, Copy, PartialEq, Debug)]
enum LabelAt {
    Below,
    Right,
}

struct Plan {
    centers: Vec<(f32, f32)>,
    r: f32,
    label_at: LabelAt,
    label_w: f32,
}

fn label_lines_h(lines: usize) -> f32 {
    LABEL_PX * 1.3 * lines.max(1) as f32
}

/// 노드 상자 높이(원 + 라벨)
fn box_h(r: f32, lh: f32, at: LabelAt) -> f32 {
    match at {
        LabelAt::Below => 2.0 * r + LABEL_GAP + lh,
        LabelAt::Right => (2.0 * r).max(lh),
    }
}

/// 원 가운데 y: 상자를 슬롯 가운데(`mid`)에 놓을 때
fn center_y(mid: f32, r: f32, lh: f32, at: LabelAt) -> f32 {
    match at {
        LabelAt::Below => mid - box_h(r, lh, at) / 2.0 + r,
        LabelAt::Right => mid,
    }
}

/// 9:16 자막 띠에 걸린 노드 상자를 위나 아래(가까운 쪽)로 민다.
fn avoid_band(st: &Stage, cy: f32, r: f32, lh: f32, at: LabelAt) -> f32 {
    let top = cy
        - match at {
            LabelAt::Below => r,
            LabelAt::Right => box_h(r, lh, at) / 2.0,
        };
    let bh = box_h(r, lh, at);
    if top < st.band.1 && top + bh > st.band.0 {
        let up = st.band.0 - bh;
        let down = st.band.1;
        let new_top = if (top - up).abs() <= (down - top).abs() {
            up
        } else {
            down
        };
        cy + (new_top - top)
    } else {
        cy
    }
}

/// 노드 자리와 크기를 정한다. `lh(i, max_w)`는 i번 노드 라벨을 폭 max_w로 줄바꿈한 높이.
fn plan(b: &Body, st: &Stage, tall: bool, top: f32, lh: &dyn Fn(usize, f32) -> f32) -> Plan {
    let n = b.nodes.len();
    let manual = n > 0 && b.nodes.iter().all(|x| x.x.is_some() && x.y.is_some());
    let rk = ranks(b);
    let nr = rk.iter().copied().max().map_or(1, |m| m + 1);
    let per_rank: Vec<Vec<usize>> = (0..nr)
        .map(|k| (0..n).filter(|&i| rk[i] == k).collect())
        .collect();
    let max_k = per_rank.iter().map(Vec::len).max().unwrap_or(1).max(1);
    let r0 = st.r0;

    if manual {
        let (x0, x1) = (st.x0, st.x1);
        let label_w = if tall { 420.0 } else { 360.0 };
        let r = r0;
        let at = LabelAt::Below;
        let centers = (0..n)
            .map(|i| {
                let nd = &b.nodes[i];
                let h = lh(i, label_w);
                let cx = x0 + nd.x.unwrap_or(0.5) * (x1 - x0);
                if tall {
                    let cy = top + nd.y.unwrap_or(0.5) * (st.b.1 - top);
                    let cy = cy.clamp(top + r, st.b.1 - box_h(r, h, at) + r);
                    (cx, avoid_band(st, cy, r, h, at))
                } else {
                    let cy = top + r + nd.y.unwrap_or(0.5) * (st.bottom - top - r);
                    (cx, cy.min(st.bottom - box_h(r, h, at) + r))
                }
            })
            .collect();
        return Plan {
            centers,
            r,
            label_at: at,
            label_w,
        };
    }

    let mut centers = vec![(0.0, 0.0); n];
    if !tall {
        let (x0, x1) = (st.x0, st.x1);
        let sx = (x1 - x0) / nr as f32;
        let sy = (st.bottom - top) / max_k as f32;
        let label_w = (sx * 0.92).min(380.0);
        let lh_max = (0..n).map(|i| lh(i, label_w)).fold(0.0f32, f32::max);
        let r = r0
            .min(sx * 0.24)
            .min((sy - LABEL_GAP - lh_max - 16.0) / 2.0)
            .max(R_MIN);
        for (k, members) in per_rank.iter().enumerate() {
            let cx = x0 + (k as f32 + 0.5) * sx;
            let sy_k = (st.bottom - top) / members.len().max(1) as f32;
            for (j, &i) in members.iter().enumerate() {
                let mid = top + (j as f32 + 0.5) * sy_k;
                centers[i] = (cx, center_y(mid, r, lh(i, label_w), LabelAt::Below));
            }
        }
        return Plan {
            centers,
            r,
            label_at: LabelAt::Below,
            label_w,
        };
    }

    let (x0, x1) = (st.x0, st.x1);
    let ha = st.a_end - top;
    let hb = st.b.1 - st.b.0;
    let ka = if nr == 1 {
        1
    } else {
        ((nr as f32 * ha / (ha + hb)).round() as usize).clamp(1, nr - 1)
    };
    let kb = nr - ka;
    let slot = |k: usize| -> (f32, f32) {
        if k < ka {
            let s = ha / ka as f32;
            (top + (k as f32 + 0.5) * s, s)
        } else {
            let s = hb / kb.max(1) as f32;
            (st.b.0 + ((k - ka) as f32 + 0.5) * s, s)
        }
    };
    let min_slot = (0..nr).map(|k| slot(k).1).fold(f32::MAX, f32::min);
    let at = if max_k <= 2 {
        LabelAt::Right
    } else {
        LabelAt::Below
    };
    let sw = (x1 - x0) / max_k as f32;
    let r = r0.min(sw * 0.2).max(R_MIN);
    let label_w = match at {
        LabelAt::Right => (sw - 2.0 * r - SIDE_GAP - 40.0).max(200.0),
        LabelAt::Below => (sw * 0.92).min(380.0),
    };
    let lh_max = (0..n).map(|i| lh(i, label_w)).fold(0.0f32, f32::max);
    let r = match at {
        LabelAt::Below => r
            .min((min_slot - LABEL_GAP - lh_max - 16.0) / 2.0)
            .max(R_MIN),
        LabelAt::Right => r.min((min_slot - 16.0) / 2.0).max(R_MIN),
    };
    for (k, members) in per_rank.iter().enumerate() {
        let (mid, _) = slot(k);
        let m = members.len().max(1) as f32;
        for (j, &i) in members.iter().enumerate() {
            let cx = match at {
                LabelAt::Right => x0 + (j as f32) * (x1 - x0) / m + (x1 - x0) / m * 0.12 + r,
                LabelAt::Below => x0 + (j as f32 + 0.5) * (x1 - x0) / m,
            };
            centers[i] = (cx, center_y(mid, r, lh(i, label_w), at));
        }
    }
    Plan {
        centers,
        r,
        label_at: at,
        label_w,
    }
}

/// 아이콘 조각: 채움(ink), 구멍(노드 바탕색으로 채움), 획(ink, 단위 좌표 폭)
enum Piece {
    Fill(tiny_skia::Path),
    Cut(tiny_skia::Path),
    Line(tiny_skia::Path, f32),
}

fn rect(x: f32, y: f32, w: f32, h: f32) -> Option<tiny_skia::Path> {
    tiny_skia::Rect::from_xywh(x, y, w, h).map(PathBuilder::from_rect)
}

fn poly(pts: &[(f32, f32)], close: bool) -> Option<tiny_skia::Path> {
    let mut pb = PathBuilder::new();
    pb.move_to(pts[0].0, pts[0].1);
    for p in &pts[1..] {
        pb.line_to(p.0, p.1);
    }
    if close {
        pb.close();
    }
    pb.finish()
}

fn ellipse(cx: f32, cy: f32, rx: f32, ry: f32) -> Option<tiny_skia::Path> {
    tiny_skia::Rect::from_xywh(cx - rx, cy - ry, 2.0 * rx, 2.0 * ry)
        .and_then(PathBuilder::from_oval)
}

/// 단위 좌표(-1..1, y 아래)의 아이콘 조각들
fn icon_pieces(name: &str) -> Vec<Piece> {
    use Piece::*;
    let mut v: Vec<Option<Piece>> = Vec::new();
    match name {
        "person" => {
            v.push(ellipse(0.0, -0.42, 0.32, 0.32).map(Fill));
            let mut pb = PathBuilder::new();
            pb.move_to(-0.72, 0.9);
            pb.line_to(-0.72, 0.42);
            pb.cubic_to(-0.72, 0.1, -0.4, -0.02, 0.0, -0.02);
            pb.cubic_to(0.4, -0.02, 0.72, 0.1, 0.72, 0.42);
            pb.line_to(0.72, 0.9);
            pb.close();
            v.push(pb.finish().map(Fill));
        }
        "building" => {
            v.push(rect(-0.55, -0.88, 1.1, 1.78).map(Fill));
            for row in 0..4 {
                for col in 0..3 {
                    v.push(
                        rect(
                            -0.4 + col as f32 * 0.3,
                            -0.72 + row as f32 * 0.3,
                            0.18,
                            0.18,
                        )
                        .map(Cut),
                    );
                }
            }
            v.push(rect(-0.12, 0.52, 0.24, 0.38).map(Cut));
        }
        "factory" => {
            v.push(
                poly(
                    &[
                        (-0.9, 0.9),
                        (-0.9, -0.15),
                        (-0.45, 0.15),
                        (-0.45, -0.15),
                        (0.0, 0.15),
                        (0.0, -0.15),
                        (0.45, 0.15),
                        (0.45, -0.85),
                        (0.8, -0.85),
                        (0.8, 0.9),
                    ],
                    true,
                )
                .map(Fill),
            );
            for k in 0..3 {
                v.push(rect(-0.75 + k as f32 * 0.42, 0.38, 0.22, 0.22).map(Cut));
            }
        }
        "money" => {
            v.push(rounded_rect(-0.92, -0.55, 1.84, 1.1, 0.12).map(|p| Line(p, 0.13)));
            v.push(ellipse(0.0, 0.0, 0.28, 0.28).map(Fill));
            v.push(ellipse(-0.62, 0.0, 0.08, 0.08).map(Fill));
            v.push(ellipse(0.62, 0.0, 0.08, 0.08).map(Fill));
        }
        "document" => {
            v.push(
                poly(
                    &[
                        (-0.62, -0.9),
                        (0.28, -0.9),
                        (0.62, -0.56),
                        (0.62, 0.9),
                        (-0.62, 0.9),
                    ],
                    true,
                )
                .map(|p| Line(p, 0.12)),
            );
            v.push(
                poly(&[(0.28, -0.9), (0.28, -0.56), (0.62, -0.56)], false).map(|p| Line(p, 0.1)),
            );
            for k in 0..3 {
                let y = -0.2 + k as f32 * 0.32;
                v.push(poly(&[(-0.38, y), (0.38, y)], false).map(|p| Line(p, 0.1)));
            }
        }
        "globe" => {
            v.push(ellipse(0.0, 0.0, 0.86, 0.86).map(|p| Line(p, 0.12)));
            v.push(ellipse(0.0, 0.0, 0.36, 0.86).map(|p| Line(p, 0.09)));
            v.push(poly(&[(-0.86, 0.0), (0.86, 0.0)], false).map(|p| Line(p, 0.09)));
            v.push(poly(&[(-0.72, -0.44), (0.72, -0.44)], false).map(|p| Line(p, 0.08)));
            v.push(poly(&[(-0.72, 0.44), (0.72, 0.44)], false).map(|p| Line(p, 0.08)));
        }
        "ship" => {
            v.push(
                poly(
                    &[(-0.95, 0.2), (0.95, 0.2), (0.62, 0.72), (-0.62, 0.72)],
                    true,
                )
                .map(Fill),
            );
            v.push(rect(-0.5, -0.26, 0.66, 0.46).map(Fill));
            v.push(rect(0.24, -0.66, 0.22, 0.46).map(Fill));
            for k in 0..3 {
                v.push(rect(-0.4 + k as f32 * 0.2, -0.14, 0.1, 0.12).map(Cut));
            }
            let mut pb = PathBuilder::new();
            pb.move_to(-0.9, 0.9);
            pb.quad_to(-0.68, 0.8, -0.45, 0.9);
            pb.quad_to(-0.22, 1.0, 0.0, 0.9);
            pb.quad_to(0.22, 0.8, 0.45, 0.9);
            pb.quad_to(0.68, 1.0, 0.9, 0.9);
            v.push(pb.finish().map(|p| Line(p, 0.07)));
        }
        "oil" => {
            let mut pb = PathBuilder::new();
            pb.move_to(0.0, -0.92);
            pb.cubic_to(0.15, -0.6, 0.66, -0.12, 0.66, 0.3);
            pb.cubic_to(0.66, 0.7, 0.36, 0.95, 0.0, 0.95);
            pb.cubic_to(-0.36, 0.95, -0.66, 0.7, -0.66, 0.3);
            pb.cubic_to(-0.66, -0.12, -0.15, -0.6, 0.0, -0.92);
            pb.close();
            v.push(pb.finish().map(Fill));
            let mut hl = PathBuilder::new();
            hl.move_to(-0.36, 0.3);
            hl.quad_to(-0.36, 0.6, -0.1, 0.7);
            v.push(hl.finish().map(|p| Line(p, 0.0)));
        }
        "chip" => {
            v.push(rounded_rect(-0.52, -0.52, 1.04, 1.04, 0.08).map(Fill));
            v.push(rect(-0.26, -0.26, 0.52, 0.52).map(Cut));
            for k in 0..3 {
                let o = -0.3 + k as f32 * 0.3;
                v.push(poly(&[(o, -0.52), (o, -0.86)], false).map(|p| Line(p, 0.1)));
                v.push(poly(&[(o, 0.52), (o, 0.86)], false).map(|p| Line(p, 0.1)));
                v.push(poly(&[(-0.52, o), (-0.86, o)], false).map(|p| Line(p, 0.1)));
                v.push(poly(&[(0.52, o), (0.86, o)], false).map(|p| Line(p, 0.1)));
            }
        }
        "bank" => {
            v.push(poly(&[(-0.92, -0.32), (0.0, -0.9), (0.92, -0.32)], true).map(Fill));
            v.push(rect(-0.92, 0.68, 1.84, 0.22).map(Fill));
            v.push(rect(-0.8, -0.24, 1.6, 0.12).map(Fill));
            for k in 0..4 {
                v.push(rect(-0.7 + k as f32 * 0.44, -0.1, 0.16, 0.74).map(Fill));
            }
        }
        _ => {}
    }
    v.into_iter()
        .flatten()
        .filter(|p| !matches!(p, Line(_, w) if *w <= 0.0))
        .collect()
}

struct NodeR {
    id: String,
    c: (f32, f32),
    at: f32,
    label: Option<(Layout, Layout)>,
    pieces: Vec<Piece>,
    badge: Option<Pixmap>,
    /// 강조 구간 (at, until)
    hi: Vec<(f32, Option<f32>)>,
}

impl NodeR {
    fn hi(&self, t: f32) -> f32 {
        self.hi
            .iter()
            .map(|&(a, u)| presence(t, a, 0.4, u, EXIT_FADE))
            .fold(0.0, f32::max)
    }
}

struct EdgeR {
    pts: [(f32, f32); 2],
    at: f32,
    dur: f32,
    dashed: bool,
    band_width: Option<f32>,
    stagger_label: bool,
    label: Option<Layout>,
}

struct Ready {
    te: Arc<TextEngine>,
    nodes: Vec<NodeR>,
    edges: Vec<EdgeR>,
    r: f32,
    label_at: LabelAt,
    heading: Option<(Layout, f32, f32)>,
    bg: [u8; 4],
    ink: [u8; 4],
    accent: [u8; 4],
    fill: [u8; 4],
}

pub struct FlowScene {
    scene: Scene,
    ready: Option<Ready>,
    backdrop: Option<vengine_backdrop::Backdrop>,
}

impl FlowScene {
    /// 장면 정의 s를 읽어 렌더링에 사용할 객체를 만든다.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(FlowScene {
            scene: s.clone(),
            ready: None,
            backdrop: None,
        })
    }

    fn who(&self) -> String {
        format!("flow 장면 [{}]", self.scene.lines.join(", "))
    }

    /// 준비된 노드 원 가운데(화면 px). 준비 전이면 빈 목록.
    pub fn node_centers(&self) -> Vec<(String, (f32, f32))> {
        self.ready
            .as_ref()
            .map(|r| r.nodes.iter().map(|n| (n.id.clone(), n.c)).collect())
            .unwrap_or_default()
    }

    /// 노드 원 반지름(px). 준비 전이면 0.
    pub fn node_radius(&self) -> f32 {
        self.ready.as_ref().map_or(0.0, |r| r.r)
    }
}

/// 원형으로 자른 그림(지름 d)
fn round_badge(path: &std::path::Path, d: u32) -> std::result::Result<Pixmap, String> {
    let img = vengine_image::load_fitted(path, d, d, vengine_image::Fit::Cover)?;
    let mut out = Pixmap::new(d, d).ok_or("배지 크기가 0이다")?;
    let half = d as f32 / 2.0;
    let Some(circle) = PathBuilder::from_circle(half, half, half) else {
        return Err("배지 원을 만들 수 없다".into());
    };
    let ox = (d as f32 - img.width() as f32) / 2.0;
    let oy = (d as f32 - img.height() as f32) / 2.0;
    let pat = Pattern::new(
        img.as_ref(),
        SpreadMode::Pad,
        FilterQuality::Bilinear,
        1.0,
        Transform::from_translate(ox, oy),
    );
    let paint = Paint {
        shader: pat,
        anti_alias: true,
        ..Paint::default()
    };
    out.fill_path(
        &circle,
        &paint,
        FillRule::Winding,
        Transform::identity(),
        None,
    );
    Ok(out)
}

impl SceneRenderer for FlowScene {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let who = self.who();
        let body = check(&self.scene.body)
            .map_err(|e| Error::Scene(format!("{who}: {}", e.join("; "))))?;
        let tl = ctx.timeline;
        let span = tl.scene_span(&self.scene);
        let theme = ctx.theme;
        let c = &theme.color;
        let te = Arc::new(
            TextEngine::new(&[
                theme.font.medium.clone(),
                theme.font.bold.clone(),
                theme.font.extrabold.clone(),
            ])
            .map_err(|e| Error::Scene(e.to_string()))?,
        );
        let tall = ctx.size.0 < ctx.size.1;
        let run = |s: &str, col: [u8; 4]| {
            vec![Run {
                text: s.to_string(),
                color: col,
            }]
        };

        let st = Stage::new(ctx.size);
        let (hx, hy) = if tall {
            (ctx.size.0 as f32 * 60.0 / 1080.0, Stage::top(ctx.size))
        } else {
            (
                ctx.size.0 as f32 * 120.0 / 1920.0,
                ctx.size.1 as f32 * 56.0 / 1080.0,
            )
        };
        let heading = body
            .heading
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|s| {
                let maxw = ctx.size.0 as f32 - 2.0 * hx;
                (
                    te.layout(&run(s, c.ink), HEADING_PX, Weight::ExtraBold, maxw),
                    hx,
                    hy,
                )
            });
        let top = match &heading {
            Some((l, _, y)) => y + l.height + 40.0,
            None => Stage::top(ctx.size),
        };

        let label_layout = |i: usize, w: f32, col: [u8; 4]| -> Option<Layout> {
            let s = body.nodes[i].label.trim();
            (!s.is_empty()).then(|| te.layout(&run(s, col), LABEL_PX, Weight::Bold, w))
        };
        let lh = |i: usize, w: f32| {
            label_layout(i, w, c.ink).map_or(0.0, |l| l.height.max(label_lines_h(l.lines)))
        };
        let pl = plan(&body, &st, tall, top, &lh);

        let r = |x: &TimeRef| tl.resolve(x);
        let mut nodes = Vec::new();
        for (i, n) in body.nodes.iter().enumerate() {
            let at = n.at.as_ref().map_or(span.0 + 0.3 + 0.35 * i as f32, r);
            let label =
                label_layout(i, pl.label_w, c.ink).zip(label_layout(i, pl.label_w, c.accent));
            let badge = match &n.image {
                Some(f) => {
                    let path = ctx.episode_dir.join(f);
                    let d = (pl.r * 2.0 * 0.92).round().max(8.0) as u32;
                    Some(
                        round_badge(&path, d)
                            .map_err(|e| Error::Scene(format!("{who}: nodes[{i}].image: {e}")))?,
                    )
                }
                None => None,
            };
            let hi = body
                .highlight
                .iter()
                .filter(|h| h.id() == n.id)
                .map(|h| match h {
                    HiJson::Id(_) => (at, None),
                    HiJson::Obj(o) => (o.at.as_ref().map_or(at, r), o.until.as_ref().map(r)),
                })
                .collect();
            nodes.push(NodeR {
                id: n.id.clone(),
                c: pl.centers[i],
                at,
                label,
                pieces: n.icon.as_deref().map(icon_pieces).unwrap_or_default(),
                badge,
                hi,
            });
        }

        let mut edges = Vec::new();
        let max_value = body
            .edges
            .iter()
            .filter_map(|e| e.value)
            .fold(0.0f64, f64::max);
        let relative_width = |e: &EdgeJson| e.value.map_or(0.0, |v| (v / max_value) as f32);
        let mut outgoing = vec![0.0f32; nodes.len()];
        let mut incoming = vec![0.0f32; nodes.len()];
        let index = |id: &str| {
            nodes
                .iter()
                .position(|n| n.id == id)
                .ok_or_else(|| Error::Scene(format!("{who}: edges: 노드 {id}를 찾지 못했습니다")))
        };
        // 연결마다 시작 노드와 끝 노드의 번호
        let ends = body
            .edges
            .iter()
            .map(|e| Ok((index(&e.from)?, index(&e.to)?)))
            .collect::<Result<Vec<_>>>()?;
        for (e, &(a, z)) in body.edges.iter().zip(&ends) {
            outgoing[a] += relative_width(e);
            incoming[z] += relative_width(e);
        }
        let max_total = outgoing
            .iter()
            .chain(&incoming)
            .copied()
            .fold(1.0f32, f32::max);
        let band_scale = pl.r * 1.35 / max_total;
        outgoing
            .iter_mut()
            .chain(&mut incoming)
            .for_each(|total| *total *= -band_scale / 2.0);
        let axis = |node: usize| {
            let (x, y) = nodes[node].c;
            if tall { x } else { y }
        };
        let mut ordered: Vec<_> = body.edges.iter().enumerate().collect();
        ordered.sort_by(|(a, _), (b, _)| axis(ends[*a].1).total_cmp(&axis(ends[*b].1)));
        let mut source_ports = vec![0.0; body.edges.len()];
        for &(i, e) in &ordered {
            let width = relative_width(e) * band_scale;
            let port = &mut outgoing[ends[i].0];
            source_ports[i] = *port + width / 2.0;
            *port += width;
        }
        ordered.sort_by(|(a, _), (b, _)| axis(ends[*a].0).total_cmp(&axis(ends[*b].0)));
        let mut target_ports = vec![0.0; body.edges.len()];
        for (i, e) in ordered {
            let width = relative_width(e) * band_scale;
            let port = &mut incoming[ends[i].1];
            target_ports[i] = *port + width / 2.0;
            *port += width;
        }
        for (i, e) in body.edges.iter().enumerate() {
            let (a, z) = ends[i];
            let (pa, pz) = (nodes[a].c, nodes[z].c);
            let (dx, dy) = (pz.0 - pa.0, pz.1 - pa.1);
            let len = (dx * dx + dy * dy).sqrt().max(1e-3);
            let cut = (pl.r + 10.0).min(len * 0.4);
            let (ux, uy) = (dx / len, dy / len);
            let at = e.at.as_ref().map_or(nodes[a].at.max(nodes[z].at) + 0.4, r);
            let label = e
                .label
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .map(|s| te.layout(&run(s, c.ink), EDGE_PX, Weight::Bold, 360.0));
            let pts = if e.value.is_some() {
                let sign = if tall { dy } else { dx }.signum();
                let band_cut = pl.r * 0.72;
                if tall {
                    [
                        (pa.0 + source_ports[i], pa.1 + sign * band_cut),
                        (pz.0 + target_ports[i], pz.1 - sign * band_cut),
                    ]
                } else {
                    [
                        (pa.0 + sign * band_cut, pa.1 + source_ports[i]),
                        (pz.0 - sign * band_cut, pz.1 + target_ports[i]),
                    ]
                }
            } else {
                let offset = if body.bidirectional { pl.r * 0.70 } else { 0.0 };
                [
                    (pa.0 + ux * cut - uy * offset, pa.1 + uy * cut + ux * offset),
                    (pz.0 - ux * cut - uy * offset, pz.1 - uy * cut + ux * offset),
                ]
            };
            edges.push(EdgeR {
                pts,
                band_width: e.value.map(|_| relative_width(e) * band_scale),
                stagger_label: tall && body.bidirectional,
                at,
                dur: e.dur,
                dashed: e.style.as_deref() == Some("dashed"),
                label,
            });
        }

        self.backdrop = vengine_backdrop::prepare(&self.scene, &self.scene.body, ctx)?;
        self.ready = Some(Ready {
            te,
            nodes,
            edges,
            r: pl.r,
            label_at: pl.label_at,
            heading,
            bg: c.bg,
            ink: c.ink,
            accent: c.accent,
            fill: mix(c.bg, c.muted, 0.22),
        });
        Ok(())
    }

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let Some(rd) = &self.ready else { return };
        let bg = rd.bg;
        pm.fill(tiny_skia::Color::from_rgba8(bg[0], bg[1], bg[2], 255));
        if let Some(b) = &self.backdrop {
            b.draw(pm, ctx);
        }
        let t = ctx.t;
        let id = Transform::identity();
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);

        if let Some((l, x, y)) = &rd.heading {
            log.push(rd.te.draw(pm, l, *x, *y, Align::Left, 1.0, 0.0));
        }

        let mut edge_labels: Vec<(&Layout, (f32, f32), f32)> = Vec::new();
        for e in &rd.edges {
            let u = ease(prog(t, e.at, e.at + e.dur));
            if u <= 0.0 {
                continue;
            }
            let (a, b) = (e.pts[0], e.pts[1]);
            let tip = (a.0 + (b.0 - a.0) * u, a.1 + (b.1 - a.1) * u);
            let (dx, dy) = (b.0 - a.0, b.1 - a.1);
            let len = (dx * dx + dy * dy).sqrt().max(1e-3);
            let (ux, uy) = (dx / len, dy / len);
            if let Some(width) = e.band_width {
                let mid = draw_band(pm, a, b, u, width, w < h, rd.accent);
                if let Some(l) = &e.label {
                    let la = prog(t, e.at + e.dur * 0.6, e.at + e.dur + 0.25);
                    if la > 0.0 {
                        edge_labels.push((l, mid, la));
                    }
                }
                continue;
            }
            let head = 22.0f32.min(len * u);
            let body_end = (tip.0 - ux * head * 0.8, tip.1 - uy * head * 0.8);
            let col = with_alpha(rd.ink, 0.85);
            if let Some(path) = {
                let mut pb = PathBuilder::new();
                pb.move_to(a.0, a.1);
                pb.line_to(body_end.0, body_end.1);
                pb.finish()
            } {
                let mut st = Stroke {
                    width: 5.0,
                    line_cap: LineCap::Round,
                    line_join: LineJoin::Round,
                    ..Stroke::default()
                };
                if e.dashed {
                    st.dash = StrokeDash::new(vec![16.0, 12.0], 0.0);
                }
                pm.stroke_path(&path, &solid_paint(col), &st, id, None);
            }
            if head > 4.0 {
                let (bx, by) = (tip.0 - ux * head, tip.1 - uy * head);
                let hw = head * 0.55;
                let mut pb = PathBuilder::new();
                pb.move_to(tip.0, tip.1);
                pb.line_to(bx - uy * hw, by + ux * hw);
                pb.line_to(bx + uy * hw, by - ux * hw);
                pb.close();
                if let Some(p) = pb.finish() {
                    pm.fill_path(&p, &solid_paint(col), FillRule::Winding, id, None);
                }
            }
            if let Some(l) = &e.label {
                let la = prog(t, e.at + e.dur * 0.6, e.at + e.dur + 0.25);
                if la > 0.0 {
                    let ph = l.height + 12.0;
                    let fractions = if e.stagger_label {
                        [0.24f32, 0.32, 0.40, 0.16, 0.50]
                    } else {
                        [0.5, 0.38, 0.62, 0.28, 0.72]
                    };
                    let mid = fractions
                        .iter()
                        .map(|&f| (a.0 + dx * f, a.1 + dy * f))
                        .find(|&(_, y)| !in_caption_band(y - ph / 2.0, ph, (w, h)))
                        .unwrap_or((a.0 + dx * 0.5, a.1 + dy * 0.5));
                    edge_labels.push((l, mid, la));
                }
            }
        }

        let r = rd.r;
        for n in &rd.nodes {
            if t < n.at {
                continue;
            }
            let a = prog(t, n.at, n.at + 0.2);
            let s = ease_out_back(prog(t, n.at, n.at + 0.45));
            let hi = n.hi(t);
            let (cx, cy) = n.c;
            let rr = (r * s).max(0.5);
            if let Some(c) = PathBuilder::from_circle(cx, cy + 5.0, rr + 4.0) {
                pm.fill_path(
                    &c,
                    &solid_paint([0, 0, 0, (90.0 * a) as u8]),
                    FillRule::Winding,
                    id,
                    None,
                );
            }
            if hi > 0.0 {
                for (sw, al) in [(26.0, 0.10), (14.0, 0.22)] {
                    if let Some(c) = PathBuilder::from_circle(cx, cy, rr + 3.0) {
                        pm.stroke_path(
                            &c,
                            &solid_paint(with_alpha(rd.accent, al * hi * a)),
                            &Stroke {
                                width: sw,
                                ..Stroke::default()
                            },
                            id,
                            None,
                        );
                    }
                }
            }
            if let Some(c) = PathBuilder::from_circle(cx, cy, rr) {
                pm.fill_path(
                    &c,
                    &solid_paint(with_alpha(rd.fill, a)),
                    FillRule::Winding,
                    id,
                    None,
                );
            }
            if let Some(b) = &n.badge {
                let k = rr * 2.0 * 0.92 / b.width() as f32;
                let tr = Transform::from_row(
                    k,
                    0.0,
                    0.0,
                    k,
                    cx - b.width() as f32 * k / 2.0,
                    cy - b.height() as f32 * k / 2.0,
                );
                pm.draw_pixmap(
                    0,
                    0,
                    b.as_ref(),
                    &PixmapPaint {
                        opacity: a,
                        quality: FilterQuality::Bilinear,
                        ..PixmapPaint::default()
                    },
                    tr,
                    None,
                );
            } else if !n.pieces.is_empty() {
                let k = rr * 0.56;
                let tr = Transform::from_row(k, 0.0, 0.0, k, cx, cy);
                let ink = with_alpha(rd.ink, a);
                for p in &n.pieces {
                    match p {
                        Piece::Fill(path) => {
                            pm.fill_path(path, &solid_paint(ink), FillRule::Winding, tr, None)
                        }
                        Piece::Cut(path) => pm.fill_path(
                            path,
                            &solid_paint(with_alpha(rd.fill, a)),
                            FillRule::Winding,
                            tr,
                            None,
                        ),
                        Piece::Line(path, sw) => {
                            let st = Stroke {
                                width: *sw,
                                line_cap: LineCap::Round,
                                line_join: LineJoin::Round,
                                ..Stroke::default()
                            };
                            pm.stroke_path(path, &solid_paint(ink), &st, tr, None);
                        }
                    }
                }
            }
            if let Some(c) = PathBuilder::from_circle(cx, cy, rr) {
                pm.stroke_path(
                    &c,
                    &solid_paint(with_alpha(rd.ink, 0.55 * a)),
                    &Stroke {
                        width: 3.0,
                        ..Stroke::default()
                    },
                    id,
                    None,
                );
            }
            if hi > 0.0 {
                if let Some(c) = PathBuilder::from_circle(cx, cy, rr + 3.0) {
                    pm.stroke_path(
                        &c,
                        &solid_paint(with_alpha(rd.accent, hi * a)),
                        &Stroke {
                            width: 6.0,
                            ..Stroke::default()
                        },
                        id,
                        None,
                    );
                }
            }
            if let Some((ink_l, acc_l)) = &n.label {
                let la = prog(t, n.at + 0.15, n.at + 0.45);
                if la > 0.0 {
                    let (x, y, al) = match rd.label_at {
                        LabelAt::Below => (cx, cy + r + LABEL_GAP, Align::Center),
                        LabelAt::Right => (cx + r + SIDE_GAP, cy - ink_l.height / 2.0, Align::Left),
                    };
                    let tb = if hi < 1.0 {
                        Some(rd.te.draw(pm, ink_l, x, y, al, la * (1.0 - hi), 2.0))
                    } else {
                        None
                    };
                    let tb2 = if hi > 0.0 {
                        Some(rd.te.draw(pm, acc_l, x, y, al, la * hi, 2.0))
                    } else {
                        None
                    };
                    if let Some(b) = tb.or(tb2) {
                        log.push(b);
                    }
                }
            }
        }

        for (l, (x, y), a) in edge_labels {
            let (pw, ph) = (l.width + 28.0, l.height + 12.0);
            if let Some(pill) = rounded_rect(x - pw / 2.0, y - ph / 2.0, pw, ph, ph / 2.0) {
                pm.fill_path(
                    &pill,
                    &solid_paint(with_alpha(rd.bg, 0.92 * a)),
                    FillRule::Winding,
                    id,
                    None,
                );
                pm.stroke_path(
                    &pill,
                    &solid_paint(with_alpha(rd.ink, 0.5 * a)),
                    &Stroke {
                        width: 2.0,
                        ..Stroke::default()
                    },
                    id,
                    None,
                );
            }
            log.push(
                rd.te
                    .draw(pm, l, x, y - l.height / 2.0, Align::Center, a, 0.0),
            );
        }
    }
}

/// 양 끝에서 단계 축에 평행하게 출입하는 띠를 앞에서부터 그린다.
fn draw_band(
    pm: &mut Pixmap,
    a: (f32, f32),
    b: (f32, f32),
    u: f32,
    width: f32,
    tall: bool,
    col: [u8; 4],
) -> (f32, f32) {
    let (c, d) = if tall {
        let my = (a.1 + b.1) * 0.5;
        ((a.0, my), (b.0, my))
    } else {
        let mx = (a.0 + b.0) * 0.5;
        ((mx, a.1), (mx, b.1))
    };
    let lerp =
        |p: (f32, f32), q: (f32, f32), t: f32| (p.0 + (q.0 - p.0) * t, p.1 + (q.1 - p.1) * t);
    let prefix = |t| {
        let (ac, cd, db) = (lerp(a, c, t), lerp(c, d, t), lerp(d, b, t));
        let (left, right) = (lerp(ac, cd, t), lerp(cd, db, t));
        (ac, left, lerp(left, right, t))
    };
    let (ctrl1, ctrl2, tip) = prefix(u);
    let offset = |(x, y): (f32, f32), half: f32| {
        if tall { (x + half, y) } else { (x, y + half) }
    };
    let half = width / 2.0;
    let upper = [a, ctrl1, ctrl2, tip].map(|point| offset(point, -half));
    let lower = [a, ctrl1, ctrl2, tip].map(|point| offset(point, half));
    let mut pb = PathBuilder::new();
    pb.move_to(upper[0].0, upper[0].1);
    pb.cubic_to(
        upper[1].0, upper[1].1, upper[2].0, upper[2].1, upper[3].0, upper[3].1,
    );
    pb.line_to(lower[3].0, lower[3].1);
    pb.cubic_to(
        lower[2].0, lower[2].1, lower[1].0, lower[1].1, lower[0].0, lower[0].1,
    );
    pb.close();
    if let Some(path) = pb.finish() {
        pm.fill_path(
            &path,
            &solid_paint(with_alpha(col, 0.72)),
            FillRule::Winding,
            Transform::identity(),
            None,
        );
    }
    prefix(0.72).2
}

/// 자막 띠: 16:9는 아래 22%, 9:16은 세로 55–70%
fn in_caption_band(y: f32, bh: f32, (w, h): (f32, f32)) -> bool {
    let (b0, b1) = if w < h {
        (0.55 * h, 0.70 * h)
    } else {
        (0.78 * h, h)
    };
    y < b1 && y + bh > b0
}

/// 장면 종류 정의. 레지스트리와 `vengine schema`가 이것을 읽는다.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "flow",
    desc: "노드와 화살표 흐름도",
    fields: &[
        vengine_core::kind::field(
            "nodes",
            "[{id, label?, icon?, image?, rights?, x?, y?, rank?, at?}]",
            true,
            "노드 1–16개",
        ),
        vengine_core::kind::field(
            "edges",
            "[{from, to, label?, style?, value?, at?, dur?}]",
            false,
            "화살표 또는 양수 value에 비례하는 띠",
        ),
        vengine_core::kind::field(
            "bidirectional",
            "불리언",
            false,
            "두 노드 사이의 반대 방향 화살표를 평행하게 배치",
        ),
        vengine_core::kind::field("highlight", "[{id, at?, ...}]", false, "노드 강조"),
        vengine_core::kind::field("heading", "문자열", false, "왼쪽 위 제목"),
    ],
    example: r#"{"kind":"flow","lines":["n01"],"nodes":[{"id":"a","label":"가"}]}"#,
    build: kind_build,
    validate: kind_validate,
};

/// 장면 정의 s에 해당하는 렌더러를 생성한다.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(FlowScene::from_scene(s)?))
}

/// 장면 본문 body의 형식을 검사해 잘못된 필드와 이유를 반환한다.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("flow", body)
}
