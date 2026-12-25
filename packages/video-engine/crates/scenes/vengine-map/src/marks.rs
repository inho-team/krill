use std::path::Path;

use serde::Deserialize;
use tiny_skia::{
    FillRule, FilterQuality, Paint, PathBuilder, Pattern, Pixmap, PixmapPaint, SpreadMode,
    StrokeDash, Transform,
};

use crate::plates::{paint, polyline, stroke};

/// 선 모양
#[derive(Deserialize, Default, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum LineStyle {
    #[default]
    Solid,
    Dashed,
    Dotted,
}

/// 메르카토르 점열을 구간마다 2차 곡선으로 휜다. `curve`는 구간 길이에 대한 휨 정도(−1..1)다.
/// 양수는 극 쪽(북반구는 북, 남반구는 남)으로, 음수는 반대쪽으로 휜다. 0이면 그대로 돌려준다.
pub fn bend(pts: &[(f64, f64)], curve: f64) -> Vec<(f64, f64)> {
    if curve == 0.0 || pts.len() < 2 {
        return pts.to_vec();
    }
    const N: usize = 40;
    let mut out = vec![pts[0]];
    for w in pts.windows(2) {
        let (a, b) = (w[0], w[1]);
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let len = (dx * dx + dy * dy).sqrt();
        if len == 0.0 {
            out.push(b);
            continue;
        }
        let (mut nx, mut ny) = (-dy / len, dx / len);
        let pole = if (a.1 + b.1) / 2.0 >= 0.0 { 1.0 } else { -1.0 };
        if ny * pole < 0.0 {
            nx = -nx;
            ny = -ny;
        }
        let k = curve * len * 0.5;
        let c = ((a.0 + b.0) / 2.0 + nx * k, (a.1 + b.1) / 2.0 + ny * k);
        for i in 1..=N {
            let u = i as f64 / N as f64;
            let v = 1.0 - u;
            out.push((
                v * v * a.0 + 2.0 * v * u * c.0 + u * u * b.0,
                v * v * a.1 + 2.0 * v * u * c.1 + u * u * b.1,
            ));
        }
    }
    out
}

fn seg_len(a: (f32, f32), b: (f32, f32)) -> f32 {
    ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt()
}

/// 점 목록 pts를 순서대로 이은 경로의 길이를 계산한다.
pub fn length(pts: &[(f32, f32)]) -> f32 {
    pts.windows(2).map(|w| seg_len(w[0], w[1])).sum()
}

/// 누적 길이의 `frac` 자리 점
pub fn point_at(pts: &[(f32, f32)], frac: f32) -> Option<(f32, f32)> {
    crate::partial_polyline(pts, frac.clamp(0.0, 1.0))
        .last()
        .copied()
}

/// 앞쪽 `start`px, 뒤쪽 `end`px을 잘라낸 점열(배지 테두리에서 선이 시작·끝나게)
pub fn trim(pts: &[(f32, f32)], start: f32, end: f32) -> Vec<(f32, f32)> {
    let total = length(pts);
    if total <= start + end + 1.0 {
        return Vec::new();
    }
    let (a, b) = (start / total, 1.0 - end / total);
    sub_polyline(pts, a, b)
}

/// 누적 길이 [a, b] 구간의 점열
pub fn sub_polyline(pts: &[(f32, f32)], a: f32, b: f32) -> Vec<(f32, f32)> {
    let head = crate::partial_polyline(pts, b);
    if a <= 0.0 {
        return head;
    }
    let total = length(&head);
    let cut = a * length(pts);
    if total <= cut {
        return Vec::new();
    }
    let mut rev: Vec<(f32, f32)> = head.into_iter().rev().collect();
    rev = crate::partial_polyline(&rev, 1.0 - cut / total);
    rev.reverse();
    rev
}

/// 선 모양대로 긋는다. 점선은 폭에 비례하는 간격, 점은 둥근 끝을 가진 짧은 대시다.
pub fn stroke_styled(
    pm: &mut Pixmap,
    pts: &[(f32, f32)],
    style: LineStyle,
    width: f32,
    color: [u8; 4],
    alpha: f32,
) {
    if pts.len() < 2 || alpha <= 0.0 {
        return;
    }
    let Some(path) = polyline(pts) else { return };
    let mut st = stroke(width);
    st.dash = match style {
        LineStyle::Solid => None,
        LineStyle::Dashed => StrokeDash::new(vec![width * 2.5, width * 2.5], 0.0),
        LineStyle::Dotted => StrokeDash::new(vec![0.1, width * 2.0], 0.0),
    };
    pm.stroke_path(
        &path,
        &paint(color, alpha),
        &st,
        Transform::identity(),
        None,
    );
}

/// 점열 끝 방향으로 채운 화살촉. 폭 6px일 때 길이 26·반폭 15(기존 경로 화살촉과 같다).
pub fn arrow_head(pm: &mut Pixmap, pts: &[(f32, f32)], width: f32, color: [u8; 4], alpha: f32) {
    if pts.len() < 2 || alpha <= 0.0 {
        return;
    }
    let e = pts[pts.len() - 1];
    let q = pts
        .iter()
        .rev()
        .skip(1)
        .find(|p| seg_len(**p, e) >= 2.0)
        .copied()
        .unwrap_or(pts[pts.len() - 2]);
    let (dx, dy) = (e.0 - q.0, e.1 - q.1);
    let len = (dx * dx + dy * dy).sqrt();
    if len <= 0.0 {
        return;
    }
    let k = (width / 6.0).max(0.7);
    let (ux, uy) = (dx / len, dy / len);
    let (bx, by) = (e.0 - ux * 26.0 * k, e.1 - uy * 26.0 * k);
    let mut pb = PathBuilder::new();
    pb.move_to(e.0 + ux * 6.0 * k, e.1 + uy * 6.0 * k);
    pb.line_to(bx - uy * 15.0 * k, by + ux * 15.0 * k);
    pb.line_to(bx + uy * 15.0 * k, by - ux * 15.0 * k);
    pb.close();
    if let Some(head) = pb.finish() {
        pm.fill_path(
            &head,
            &paint(color, alpha),
            FillRule::Winding,
            Transform::identity(),
            None,
        );
    }
}

/// 배지 테두리 두께(px)
pub const BADGE_RING: f32 = 4.0;

/// 원형으로 자른 이미지 배지(지름 `d`, 바깥 테두리 `ring` 색, 아래 그림자). 결과 크기는 d + 2·(테두리+그림자 여백).
pub fn make_badge(path: &Path, d: u32, ring: [u8; 4]) -> Result<Pixmap, String> {
    if !path.is_file() {
        return Err(format!("image 그림이 없다: {}", path.display()));
    }
    let img = vengine_image::load_fitted(path, d.max(2), d.max(2), vengine_image::Fit::Cover)?;
    let pad = BADGE_RING + 6.0;
    let full = (d as f32 + 2.0 * pad).ceil() as u32;
    let mut out = Pixmap::new(full, full).ok_or("배지 크기가 잘못됐다")?;
    let c = full as f32 / 2.0;
    let r = d as f32 / 2.0;
    let id = Transform::identity();
    if let Some(sh) = PathBuilder::from_circle(c, c + 2.0, r + BADGE_RING + 3.0) {
        out.fill_path(
            &sh,
            &paint([0, 0, 0, 255], 0.35),
            FillRule::Winding,
            id,
            None,
        );
    }
    if let Some(rc) = PathBuilder::from_circle(c, c, r + BADGE_RING) {
        out.fill_path(&rc, &paint(ring, 1.0), FillRule::Winding, id, None);
    }
    if let Some(ic) = PathBuilder::from_circle(c, c, r) {
        let shader = Pattern::new(
            img.as_ref(),
            SpreadMode::Pad,
            FilterQuality::Bilinear,
            1.0,
            Transform::from_translate(c - img.width() as f32 / 2.0, c - img.height() as f32 / 2.0),
        );
        let p = Paint {
            shader,
            anti_alias: true,
            ..Paint::default()
        };
        out.fill_path(&ic, &p, FillRule::Winding, id, None);
    }
    Ok(out)
}

/// 배지를 화면 (x, y) 가운데에 배율 `scale`, 불투명도 `alpha`로 그린다.
pub fn draw_badge(pm: &mut Pixmap, badge: &Pixmap, x: f32, y: f32, scale: f32, alpha: f32) {
    if scale <= 0.01 || alpha <= 0.0 {
        return;
    }
    let half = badge.width() as f32 * scale / 2.0;
    let paint = PixmapPaint {
        opacity: alpha.clamp(0.0, 1.0),
        quality: FilterQuality::Bilinear,
        ..PixmapPaint::default()
    };
    vengine_core::draw::draw_pixmap_subpixel(
        pm,
        badge.as_ref(),
        &paint,
        Transform::from_row(scale, 0.0, 0.0, scale, x - half, y - half),
    );
}

/// 콜아웃 카드가 붙는 쪽
#[derive(Deserialize, Default, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    #[default]
    Auto,
    Left,
    Right,
}

/// 앵커에서 카드까지 가로 거리와 카드 가운데의 위쪽 거리(px)
pub const CARD_DX: f32 = 110.0;
pub const CARD_DY: f32 = 90.0;

/// 앵커 (ax, ay)에 붙는 w×h 카드의 왼쪽 위 좌표. 화면 가장자리 안쪽으로 밀고 자막 자리를 피한다.
/// 16:9 자막은 아래(위쪽 경계 약 78%), 9:16 자막은 세로 62% 가운데(55–70% 띠)다.
pub fn place_card(
    ax: f32,
    ay: f32,
    cw: f32,
    ch: f32,
    side: Side,
    (w, h): (f32, f32),
) -> (f32, f32) {
    let right = match side {
        Side::Right => true,
        Side::Left => false,
        Side::Auto => ax <= w / 2.0,
    };
    let mut x = if right {
        ax + CARD_DX
    } else {
        ax - CARD_DX - cw
    };
    let mut y = ay - CARD_DY - ch / 2.0;
    let m = 0.04 * w;
    x = x.clamp(m, (w - m - cw).max(m));
    let tall = w < h;
    let (top, bottom) = if tall {
        (0.08 * h, 0.93 * h)
    } else {
        (0.07 * h, 0.78 * h)
    };
    y = y.clamp(top, (bottom - ch).max(top));
    if tall {
        let (b0, b1) = caption_band(w, h);
        if y < b1 && y + ch > b0 {
            let up = b0 - 8.0 - ch;
            let down = b1 + 8.0;
            y = if (y - up).abs() <= (down - y).abs() && up >= top {
                up
            } else {
                down.min(bottom - ch)
            };
        }
    }
    (x, y)
}

/// 자막이 놓이는 세로 띠(위, 아래). 16:9는 아래 22%, 9:16은 세로 55–70%.
pub fn caption_band(w: f32, h: f32) -> (f32, f32) {
    if w < h {
        (0.55 * h, 0.70 * h)
    } else {
        (0.78 * h, h)
    }
}

/// 세로 구간 [y, y+bh]가 자막 띠에 걸리는지
pub fn in_caption_band(y: f32, bh: f32, (w, h): (f32, f32)) -> bool {
    let (b0, b1) = caption_band(w, h);
    y < b1 && y + bh > b0
}

/// 직사각형 위에서 점과 가장 가까운 점
pub fn nearest_on_rect(px: f32, py: f32, x: f32, y: f32, w: f32, h: f32) -> (f32, f32) {
    (px.clamp(x, x + w), py.clamp(y, y + h))
}
