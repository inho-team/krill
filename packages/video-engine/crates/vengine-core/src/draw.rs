use tiny_skia::{
    FilterQuality, LineCap, LineJoin, Paint, PathBuilder, Pixmap, PixmapPaint, PixmapRef, Stroke,
    Transform,
};

use crate::effects::{ease, prog};

/// Rounded rectangle path (the radius never exceeds half the short side)
pub fn rounded_rect(x: f32, y: f32, w: f32, h: f32, r: f32) -> Option<tiny_skia::Path> {
    let r = r.min(w / 2.0).min(h / 2.0).max(0.0);
    let k = 0.552_284_8 * r;
    let mut pb = PathBuilder::new();
    pb.move_to(x + r, y);
    pb.line_to(x + w - r, y);
    pb.cubic_to(x + w - r + k, y, x + w, y + r - k, x + w, y + r);
    pb.line_to(x + w, y + h - r);
    pb.cubic_to(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h);
    pb.line_to(x + r, y + h);
    pb.cubic_to(x + r - k, y + h, x, y + h - r + k, x, y + h - r);
    pb.line_to(x, y + r);
    pb.cubic_to(x, y + r - k, x + r - k, y, x + r, y);
    pb.close();
    pb.finish()
}

/// Draws src onto pm with paint and transform tf, keeping subpixel movement.
pub fn draw_pixmap_subpixel(
    pm: &mut Pixmap,
    src: PixmapRef<'_>,
    paint: &PixmapPaint,
    tf: Transform,
) {
    let translate_only = tf.sx == 1.0 && tf.sy == 1.0 && tf.kx == 0.0 && tf.ky == 0.0;
    let fractional = tf.tx != tf.tx.trunc() || tf.ty != tf.ty.trunc();
    if !(translate_only && fractional) {
        pm.draw_pixmap(0, 0, src, paint, tf, None);
        return;
    }
    const NUDGE: f32 = 1.0 + 1.0 / 1_048_576.0;
    let (w, h) = (src.width() as f32, src.height() as f32);
    let shader_tf = Transform::from_translate(-w / 2.0, -h / 2.0)
        .post_scale(NUDGE, NUDGE)
        .post_translate(w / 2.0 + tf.tx, h / 2.0 + tf.ty);
    let Some(rect) = tiny_skia::Rect::from_xywh(tf.tx, tf.ty, w, h) else {
        return;
    };
    let fill = Paint {
        shader: tiny_skia::Pattern::new(
            src,
            tiny_skia::SpreadMode::Pad,
            FilterQuality::Bilinear,
            paint.opacity,
            shader_tf,
        ),
        blend_mode: paint.blend_mode,
        anti_alias: true,
        force_hq_pipeline: false,
    };
    pm.fill_path(
        &PathBuilder::from_rect(rect),
        &fill,
        tiny_skia::FillRule::Winding,
        Transform::identity(),
        None,
    );
}

/// Parses `#RRGGBB` into RGBA (alpha 255).
pub fn parse_hex(s: &str) -> Option<[u8; 4]> {
    let h = s.strip_prefix('#')?;
    if h.len() != 6 || !h.is_ascii() {
        return None;
    }
    let v = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    Some([v(0)?, v(2)?, v(4)?, 255])
}

/// Color a mixed toward b by t (alpha 255)
pub fn mix(a: [u8; 4], b: [u8; 4], t: f32) -> [u8; 4] {
    let m = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round() as u8;
    [m(a[0], b[0]), m(a[1], b[1]), m(a[2], b[2]), 255]
}

/// Color with its alpha multiplied by `a` (clamped to 0–1)
pub fn with_alpha(c: [u8; 4], a: f32) -> [u8; 4] {
    [
        c[0],
        c[1],
        c[2],
        (c[3] as f32 * a.clamp(0.0, 1.0)).round() as u8,
    ]
}

/// Solid paint with anti-aliasing
pub fn solid_paint(c: [u8; 4]) -> Paint<'static> {
    let mut p = Paint::default();
    p.set_color_rgba8(c[0], c[1], c[2], c[3]);
    p.anti_alias = true;
    p
}

/// Arrow strokes: the shaft and the two sides of the head. `head` is the head length (px).
pub fn arrow_paths(a: (f32, f32), b: (f32, f32), head: f32) -> Vec<Vec<(f32, f32)>> {
    let ang = (a.1 - b.1).atan2(a.0 - b.0);
    let tip = |d: f32| (b.0 + head * (ang + d).cos(), b.1 + head * (ang + d).sin());
    let spread = 0.45;
    vec![vec![a, b], vec![b, tip(spread)], vec![b, tip(-spread)]]
}

/// Rectangle outline (one clockwise turn from the top left)
pub fn box_path(x: f32, y: f32, w: f32, h: f32) -> Vec<(f32, f32)> {
    vec![(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)]
}

/// Ellipse fitted into the box (one clockwise turn from the top center)
pub fn ellipse_path(x: f32, y: f32, w: f32, h: f32) -> Vec<(f32, f32)> {
    let n = 96;
    (0..=n)
        .map(|i| {
            let a = -std::f32::consts::FRAC_PI_2 + std::f32::consts::TAU * i as f32 / n as f32;
            (
                x + w / 2.0 + w / 2.0 * a.cos(),
                y + h / 2.0 + h / 2.0 * a.sin(),
            )
        })
        .collect()
}

/// Draws proofreading marks in the same order for text and screen areas.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Correction {
    Strike,
    Cross,
    Underline,
}

impl Correction {
    /// Builds the shape paths for the top left x, y and size w, h.
    pub fn paths(self, [x, y, w, h]: [f32; 4]) -> Vec<Vec<(f32, f32)>> {
        match self {
            Self::Cross => vec![vec![(x, y), (x + w, y + h)], vec![(x + w, y), (x, y + h)]],
            Self::Strike | Self::Underline => {
                let baseline = y + if matches!(self, Self::Strike) {
                    h * 0.5
                } else {
                    h
                };
                vec![vec![(x, baseline), (x + w, baseline)]]
            }
        }
    }
}

/// A set of strokes drawn along their total length over `dur` from `at`
pub struct Strokes {
    pub subpaths: Vec<Vec<(f32, f32)>>,
    pub total: f32,
    pub color: [u8; 4],
    pub width: f32,
    pub at: f32,
    pub dur: f32,
}

impl Strokes {
    /// Creates strokes from subpaths, color and width to be drawn for dur seconds from at.
    pub fn new(
        subpaths: Vec<Vec<(f32, f32)>>,
        color: [u8; 4],
        width: f32,
        at: f32,
        dur: f32,
    ) -> Self {
        let total = subpaths
            .iter()
            .map(|p| {
                p.windows(2)
                    .map(|w| ((w[1].0 - w[0].0).powi(2) + (w[1].1 - w[0].1).powi(2)).sqrt())
                    .sum::<f32>()
            })
            .sum();
        Strokes {
            subpaths,
            total,
            color,
            width,
            at,
            dur,
        }
    }

    /// Draws as far as the progress at time t (multiplied by alpha `alpha`). Returns true if anything was drawn.
    pub fn draw(&self, pm: &mut Pixmap, t: f32, alpha: f32) -> bool {
        let u = ease(prog(t, self.at, self.at + self.dur));
        if u <= 0.0 || self.total <= 0.0 || alpha <= 0.0 {
            return false;
        }
        let mut left = self.total * u;
        let mut pb = PathBuilder::new();
        'outer: for sub in &self.subpaths {
            if left <= 0.0 {
                break;
            }
            pb.move_to(sub[0].0, sub[0].1);
            for w in sub.windows(2) {
                let len = ((w[1].0 - w[0].0).powi(2) + (w[1].1 - w[0].1).powi(2)).sqrt();
                if left >= len {
                    pb.line_to(w[1].0, w[1].1);
                    left -= len;
                } else {
                    let k = if len > 0.0 { left / len } else { 0.0 };
                    pb.line_to(
                        w[0].0 + (w[1].0 - w[0].0) * k,
                        w[0].1 + (w[1].1 - w[0].1) * k,
                    );
                    break 'outer;
                }
            }
        }
        let Some(path) = pb.finish() else {
            return false;
        };
        let stroke = Stroke {
            width: self.width,
            line_cap: LineCap::Round,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        let mut c = self.color;
        c[3] = (c[3] as f32 * alpha.clamp(0.0, 1.0)).round() as u8;
        pm.stroke_path(&path, &solid_paint(c), &stroke, Transform::identity(), None);
        true
    }
}

/// Composites black at opacity alpha onto pixel, matching tiny-skia's 8-bit SourceOver rounding.
#[inline]
fn darken(pixel: &mut [u8], alpha: u8) {
    let keep = 255 - u16::from(alpha);
    for value in pixel.iter_mut() {
        *value = ((u16::from(*value) * keep + 255) >> 8) as u8;
    }
    pixel[3] += alpha;
}

/// Applies the opacity mask of black to each pixel of pm in order.
pub fn apply_black_mask(pm: &mut Pixmap, mask: &[u8]) {
    assert_eq!(pm.data().len() / 4, mask.len());
    for (pixel, &alpha) in pm.data_mut().chunks_exact_mut(4).zip(mask) {
        darken(pixel, alpha);
    }
}

/// Composites a black band from top to bottom of pm, defined by stops of position and opacity.
pub fn black_band(pm: &mut Pixmap, top: f32, bottom: f32, stops: &[(f32, f32)]) {
    use tiny_skia::{Color, GradientStop, LinearGradient, Point, Rect, SpreadMode};
    let Some(rect) = Rect::from_ltrb(0.0, top.max(0.0), 1.0, bottom.min(pm.height() as f32)) else {
        return;
    };
    let colors = stops
        .iter()
        .map(|&(position, alpha)| {
            GradientStop::new(
                position,
                Color::from_rgba(0., 0., 0., alpha.clamp(0., 1.)).unwrap_or(Color::TRANSPARENT),
            )
        })
        .collect();
    let Some(shader) = LinearGradient::new(
        Point::from_xy(0., top),
        Point::from_xy(0., bottom),
        colors,
        SpreadMode::Pad,
        Transform::identity(),
    ) else {
        return;
    };
    let Some(mut column) = Pixmap::new(1, pm.height()) else {
        return;
    };
    let paint = Paint {
        shader,
        anti_alias: false,
        ..Paint::default()
    };
    column.fill_rect(rect, &paint, Transform::identity(), None);
    let stride = pm.width() as usize * 4;
    for (row, color) in pm.data_mut().chunks_exact_mut(stride).zip(column.pixels()) {
        let alpha = color.alpha();
        if alpha != 0 {
            for pixel in row.chunks_exact_mut(4) {
                darken(pixel, alpha);
            }
        }
    }
}

#[cfg(test)]
mod black_tests {
    use super::*;
    use tiny_skia::{Color, GradientStop, LinearGradient, Point, Rect, SpreadMode};

    /// Compares every combination of background channel value and opacity with the original compositing.
    #[test]
    fn black_mask_matches_source_over() {
        let mut image = Pixmap::new(256, 256).unwrap();
        for (i, pixel) in image.data_mut().chunks_exact_mut(4).enumerate() {
            pixel.copy_from_slice(&[i as u8, 0, i as u8, i as u8]);
        }
        let mut expected = image.clone();
        let mut mask = Vec::new();
        for alpha in 0..=255u8 {
            mask.extend([alpha; 256]);
            let mut paint = Paint::default();
            paint.set_color_rgba8(0, 0, 0, alpha);
            expected.fill_rect(
                Rect::from_xywh(0., f32::from(alpha), 256., 1.).unwrap(),
                &paint,
                Transform::identity(),
                None,
            );
        }
        apply_black_mask(&mut image, &mask);
        assert!(image.data() == expected.data());
    }

    /// Checks that compositing one column and the full width give the same result at fractional positions and screen edges.
    #[test]
    fn column_matches_full_width() {
        for (top, bottom) in [(-4.3, 33.5), (11.3, 54.7), (0., 49.), (9.5, 22.25)] {
            let mut pm = Pixmap::new(129, 49).unwrap();
            pm.fill(Color::from_rgba8(193, 89, 137, 210));
            let mut expected = pm.clone();
            let stops = [(0., 0.62), (0.55, 0.37), (1., 0.)];
            black_band(&mut pm, top, bottom, &stops);
            let shader = LinearGradient::new(
                Point::from_xy(0., top),
                Point::from_xy(0., bottom),
                stops
                    .iter()
                    .map(|&(t, a)| GradientStop::new(t, Color::from_rgba(0., 0., 0., a).unwrap()))
                    .collect(),
                SpreadMode::Pad,
                Transform::identity(),
            )
            .unwrap();
            let rect = Rect::from_ltrb(0., top.max(0.), 129., bottom.min(49.)).unwrap();
            expected.fill_rect(
                rect,
                &Paint {
                    shader,
                    anti_alias: false,
                    ..Paint::default()
                },
                Transform::identity(),
                None,
            );
            assert!(pm.data() == expected.data(), "{top}..{bottom}");
        }
    }
}

#[cfg(test)]
mod subpixel_tests {
    use super::draw_pixmap_subpixel;
    use tiny_skia::{Color, Pixmap, PixmapPaint, Transform};

    fn column_centroid(tx: f32) -> f64 {
        let mut src = Pixmap::new(4, 4).unwrap();
        src.fill(Color::WHITE);
        let mut pm = Pixmap::new(32, 8).unwrap();
        draw_pixmap_subpixel(
            &mut pm,
            src.as_ref(),
            &PixmapPaint::default(),
            Transform::from_translate(tx, 2.0),
        );
        let (mut m, mut s) = (0.0, 0.0);
        for x in 0..32u32 {
            let v = pm.pixel(x, 4).unwrap().alpha() as f64;
            m += (x as f64 + 0.5) * v;
            s += v;
        }
        m / s
    }

    #[test]
    fn fractional_translate_moves_by_fraction() {
        for k in 0..=8 {
            let tx = 10.0 + k as f32 * 0.25;
            let c = column_centroid(tx);
            assert!(
                (c - (tx as f64 + 2.0)).abs() < 0.01,
                "tx {tx}: centroid {c:.4}"
            );
        }
    }

    #[test]
    fn integer_translate_matches_draw_pixmap() {
        let mut src = Pixmap::new(5, 3).unwrap();
        src.fill(Color::from_rgba8(200, 100, 50, 255));
        let tf = Transform::from_translate(7.0, 2.0);
        let (mut a, mut b) = (Pixmap::new(20, 10).unwrap(), Pixmap::new(20, 10).unwrap());
        a.draw_pixmap(0, 0, src.as_ref(), &PixmapPaint::default(), tf, None);
        draw_pixmap_subpixel(&mut b, src.as_ref(), &PixmapPaint::default(), tf);
        assert_eq!(a.data(), b.data());
    }
}
