//! Page images, highlighters, blur and edge handling

use super::*;

pub(super) struct PageLevel {
    pub(super) scale: f32,
    pub(super) image: Pixmap,
    pub(super) bands: Option<Vec<Rect>>,
}

/// Leaves room for the bicubic sample radius and rounding around the opaque pixels of the text layer image, and merges overlapping rows.
pub(super) fn text_bands(image: &Pixmap) -> Option<Vec<Rect>> {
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
    /// Draws the text bands or the whole photo onto pm with the transform tr, keeping the original page coordinates.
    pub(super) fn draw(&self, pm: &mut Pixmap, tr: Transform) {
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

/// Computes the progress and opacity of highlighter m at t seconds.
pub(super) fn mark_state(m: &Mark, t: f32) -> (f32, f32) {
    (
        ease(prog(t, m.at, m.at + m.dur)),
        exit_alpha(t, m.until, EXIT_FADE),
    )
}

/// Draws highlighter m at t seconds onto pm with the coordinate transform to_screen and scale z.
pub(super) fn draw_mark(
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

pub(super) fn fill(pm: &mut Pixmap, r: [f32; 4], c: [u8; 4], alpha: f32, blend: BlendMode) {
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

/// Samples the screen placement position on both sides of time t within the scene span to set the radius of vertical movement.
pub(super) fn scroll_radius(
    t: f32,
    span: (f32, f32),
    position: impl Fn(f32) -> (f32, f32, f32),
) -> usize {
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

/// Averages radius pixels vertically in pm. Beyond both ends, the edge rows are extended.
pub(super) fn blur_rows(pm: &mut Pixmap, radius: usize) {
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

/// Vertical gradient band from y_from (transparent) to y_to (desk color)
pub(super) fn edge_fade(pm: &mut Pixmap, c: [u8; 4], x: f32, w: f32, y_from: f32, y_to: f32) {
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
