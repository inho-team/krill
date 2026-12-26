use tiny_skia::{
    FillRule, LineCap, LineJoin, Paint, Path, PathBuilder, Pixmap, Rect, Stroke, Transform,
};

pub(crate) fn paint(c: [u8; 4], alpha: f32) -> Paint<'static> {
    let mut p = Paint::default();
    p.set_color_rgba8(
        c[0],
        c[1],
        c[2],
        (c[3] as f32 * alpha.clamp(0.0, 1.0)).round() as u8,
    );
    p.anti_alias = true;
    p
}

pub(crate) fn fill_rect(pm: &mut Pixmap, x: f32, y: f32, w: f32, h: f32, c: [u8; 4], alpha: f32) {
    let (x, w) = snap_thin_span(x, w);
    if let Some(r) = Rect::from_xywh(x, y, w, h) {
        pm.fill_rect(r, &paint(c, alpha), Transform::identity(), None);
    }
}

/// A rectangle narrower than 2px whose two ends fall in different pixels gets an inner width of 0 in tiny-skia's anti-aliased rectangle fill, which stops a debug build (`debug_assert!(false)` in hairline_aa.rs). Such thin horizontal spans are snapped to whole pixel boundaries and drawn at least 1px wide.
pub(crate) fn snap_thin_span(x: f32, w: f32) -> (f32, f32) {
    if !(w > 0.0 && w < 2.0) {
        return (x, w);
    }
    let x0 = x.round();
    let x1 = (x + w).round().max(x0 + 1.0);
    (x0, x1 - x0)
}

pub(crate) fn fill_circle(pm: &mut Pixmap, x: f32, y: f32, r: f32, c: [u8; 4]) {
    if r <= 0.0 {
        return;
    }
    let mut pb = PathBuilder::new();
    pb.push_circle(x, y, r);
    if let Some(p) = pb.finish() {
        pm.fill_path(
            &p,
            &paint(c, 1.0),
            FillRule::Winding,
            Transform::identity(),
            None,
        );
    }
}

pub(crate) fn stroke_line(pm: &mut Pixmap, a: (f32, f32), b: (f32, f32), width: f32, c: [u8; 4]) {
    let mut pb = PathBuilder::new();
    pb.move_to(a.0, a.1);
    pb.line_to(b.0, b.1);
    if let Some(p) = pb.finish() {
        let st = Stroke {
            width,
            line_cap: LineCap::Round,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        pm.stroke_path(&p, &paint(c, 1.0), &st, Transform::identity(), None);
    }
}

pub(crate) fn round_rect_path(x: f32, y: f32, w: f32, h: f32, r: f32) -> Option<Path> {
    let r = r.min(w / 2.0).min(h / 2.0);
    let mut pb = PathBuilder::new();
    pb.move_to(x + r, y);
    pb.line_to(x + w - r, y);
    pb.quad_to(x + w, y, x + w, y + r);
    pb.line_to(x + w, y + h - r);
    pb.quad_to(x + w, y + h, x + w - r, y + h);
    pb.line_to(x + r, y + h);
    pb.quad_to(x, y + h, x, y + h - r);
    pb.line_to(x, y + r);
    pb.quad_to(x, y, x + r, y);
    pb.close();
    pb.finish()
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn fill_round_rect(
    pm: &mut Pixmap,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    r: f32,
    c: [u8; 4],
    alpha: f32,
) {
    if let Some(p) = round_rect_path(x, y, w, h, r) {
        pm.fill_path(
            &p,
            &paint(c, alpha),
            FillRule::Winding,
            Transform::identity(),
            None,
        );
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn stroke_round_rect(
    pm: &mut Pixmap,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    r: f32,
    width: f32,
    c: [u8; 4],
    alpha: f32,
) {
    let k = width / 2.0;
    if let Some(p) = round_rect_path(x + k, y + k, w - width, h - width, (r - k).max(0.0)) {
        pm.stroke_path(
            &p,
            &paint(c, alpha),
            &Stroke {
                width,
                ..Stroke::default()
            },
            Transform::identity(),
            None,
        );
    }
}

/// WCAG relative luminance
pub(crate) fn rel_luminance(c: [u8; 4]) -> f32 {
    let lin = |v: u8| {
        let v = v as f32 / 255.0;
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
}

/// a mixed toward b by k
pub(crate) fn mix(a: [u8; 4], b: [u8; 4], k: f32) -> [u8; 4] {
    let f = |i: usize| (a[i] as f32 + (b[i] as f32 - a[i] as f32) * k).round() as u8;
    [f(0), f(1), f(2), 255]
}

pub(crate) fn stroke_circle(
    pm: &mut Pixmap,
    x: f32,
    y: f32,
    r: f32,
    width: f32,
    c: [u8; 4],
    alpha: f32,
) {
    if r <= 0.0 {
        return;
    }
    let mut pb = PathBuilder::new();
    pb.push_circle(x, y, r);
    if let Some(p) = pb.finish() {
        pm.stroke_path(
            &p,
            &paint(c, alpha),
            &Stroke {
                width,
                ..Stroke::default()
            },
            Transform::identity(),
            None,
        );
    }
}

/// Draws the outline of a rectangle of width w and height h at (x, y) on pm with thickness width, color c and opacity alpha.
pub(crate) fn stroke_rect(
    pm: &mut Pixmap,
    (x, y, w, h): (f32, f32, f32, f32),
    width: f32,
    c: [u8; 4],
    alpha: f32,
) {
    if let Some(r) = Rect::from_xywh(
        x + width / 2.0,
        y + width / 2.0,
        (w - width).max(0.5),
        (h - width).max(0.5),
    ) {
        let p = PathBuilder::from_rect(r);
        pm.stroke_path(
            &p,
            &paint(c, alpha),
            &Stroke {
                width,
                ..Stroke::default()
            },
            Transform::identity(),
            None,
        );
    }
}

/// Point at radius r and angle a (radians) clockwise from 12 o'clock
pub(crate) fn polar(cx: f32, cy: f32, r: f32, a: f32) -> (f32, f32) {
    (cx + r * a.sin(), cy - r * a.cos())
}

/// Ring segment (inner r0, outer r1, angles a0→a1). Approximated by line segments of at most 1 degree.
pub(crate) fn sector_path(cx: f32, cy: f32, r0: f32, r1: f32, a0: f32, a1: f32) -> Option<Path> {
    if (a1 - a0).partial_cmp(&1e-4) != Some(std::cmp::Ordering::Greater) {
        return None;
    }
    let k = ((a1 - a0).to_degrees().ceil() as usize).max(2);
    let at = |j: usize| a0 + (a1 - a0) * j as f32 / k as f32;
    let mut pb = PathBuilder::new();
    let (x, y) = polar(cx, cy, r1, a0);
    pb.move_to(x, y);
    for j in 1..=k {
        let (x, y) = polar(cx, cy, r1, at(j));
        pb.line_to(x, y);
    }
    for j in (0..=k).rev() {
        let (x, y) = polar(cx, cy, r0, at(j));
        pb.line_to(x, y);
    }
    pb.close();
    pb.finish()
}

pub(crate) fn stroke_poly(pm: &mut Pixmap, pts: &[(f32, f32)], width: f32, c: [u8; 4], alpha: f32) {
    let mut pb = PathBuilder::new();
    for (k, &(x, y)) in pts.iter().enumerate() {
        if k == 0 {
            pb.move_to(x, y)
        } else {
            pb.line_to(x, y)
        }
    }
    if let Some(p) = pb.finish() {
        let st = Stroke {
            width,
            line_cap: LineCap::Round,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        pm.stroke_path(&p, &paint(c, alpha), &st, Transform::identity(), None);
    }
}
