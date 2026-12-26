use std::path::Path;

use serde::Deserialize;
use tiny_skia::{
    FillRule, FilterQuality, Paint, PathBuilder, Pattern, Pixmap, PixmapPaint, SpreadMode,
    StrokeDash, Transform,
};

use crate::plates::{paint, polyline, stroke};

/// Line style
#[derive(Deserialize, Default, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum LineStyle {
    #[default]
    Solid,
    Dashed,
    Dotted,
}

/// Bends each segment of a line of Mercator points into a quadratic curve. `curve` is how far it bends relative to the segment length (−1..1).
/// Positive values bend toward the pole (north in the northern hemisphere, south in the southern) and negative ones the other way. Returned as is when 0.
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

/// Computes the length of the path that joins the point list pts in order.
pub fn length(pts: &[(f32, f32)]) -> f32 {
    pts.windows(2).map(|w| seg_len(w[0], w[1])).sum()
}

/// Point at `frac` of the cumulative length
pub fn point_at(pts: &[(f32, f32)], frac: f32) -> Option<(f32, f32)> {
    crate::partial_polyline(pts, frac.clamp(0.0, 1.0))
        .last()
        .copied()
}

/// Points with `start`px cut from the front and `end`px from the back (so that lines start and end at the badge border)
pub fn trim(pts: &[(f32, f32)], start: f32, end: f32) -> Vec<(f32, f32)> {
    let total = length(pts);
    if total <= start + end + 1.0 {
        return Vec::new();
    }
    let (a, b) = (start / total, 1.0 - end / total);
    sub_polyline(pts, a, b)
}

/// Points in the range [a, b] of the cumulative length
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

/// Strokes in the line style. Dashes have gaps in proportion to the width, and dots are short dashes with round ends.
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

/// Filled arrowhead in the direction of the end of the points. At a width of 6px, length 26 and half width 15 (same as the existing route arrowhead).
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

/// Thickness of the badge border (px)
pub const BADGE_RING: f32 = 4.0;

/// Image badge cropped to a circle (diameter `d`, outer border in the `ring` color, shadow below). The result size is d + 2·(border + shadow margin).
pub fn make_badge(path: &Path, d: u32, ring: [u8; 4]) -> Result<Pixmap, String> {
    if !path.is_file() {
        return Err(format!("image not found: {}", path.display()));
    }
    let img = vengine_image::load_fitted(path, d.max(2), d.max(2), vengine_image::Fit::Cover)?;
    let pad = BADGE_RING + 6.0;
    let full = (d as f32 + 2.0 * pad).ceil() as u32;
    let mut out = Pixmap::new(full, full).ok_or("the badge size is invalid")?;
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

/// Draws the badge centered at (x, y) on the screen with the scale `scale` and opacity `alpha`.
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

/// Side the callout card is attached to
#[derive(Deserialize, Default, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    #[default]
    Auto,
    Left,
    Right,
}

/// Horizontal distance from the anchor to the card, and how far above the anchor the middle of the card is (px)
pub const CARD_DX: f32 = 110.0;
pub const CARD_DY: f32 = 90.0;

/// Top left coordinates of a w×h card attached to the anchor (ax, ay). Pushed inside the screen edges and kept away from the subtitles.
/// The 16:9 subtitles are at the bottom (upper edge at about 78%) and the 9:16 ones are centered at 62% of the height (the 55–70% band).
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

/// Vertical band of the subtitles (top, bottom). The bottom 22% at 16:9, 55–70% of the height at 9:16.
pub fn caption_band(w: f32, h: f32) -> (f32, f32) {
    if w < h {
        (0.55 * h, 0.70 * h)
    } else {
        (0.78 * h, h)
    }
}

/// Whether the vertical range [y, y+bh] touches the subtitle band
pub fn in_caption_band(y: f32, bh: f32, (w, h): (f32, f32)) -> bool {
    let (b0, b1) = caption_band(w, h);
    y < b1 && y + bh > b0
}

/// Point on the rectangle closest to the point
pub fn nearest_on_rect(px: f32, py: f32, x: f32, y: f32, w: f32, h: f32) -> (f32, f32) {
    (px.clamp(x, x + w), py.clamp(y, y + h))
}
