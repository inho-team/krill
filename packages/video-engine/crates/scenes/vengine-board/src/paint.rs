//! Draws photos, stamps and text blocks

use super::*;

/// Transform from the preparation canvas (composition × pre) to the screen (scale, x, y).
/// Without a camera it is the identity on landscape screens and `tall_fit` on portrait ones. With a camera, the composition box (the 16:9 board placed on the screen) is treated as an image and placed with `camera::place`. The stage is the full screen width, and its vertical center matches that of the composition box (at zoom 1, the same place as without a camera).
pub(super) fn screen_fit(r: &Ready, frame: (u32, u32), t: f32) -> (f32, f32, f32) {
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

/// Photo: appears over `dur` from `at`. Rotates around its center.
pub(super) fn draw_photo(pm: &mut Pixmap, p: &Photo, to_screen: Transform, t: f32) {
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

/// Stamp: appears over STAMP_POP seconds from `at`, shrinking from STAMP_FROM times to its normal size.
pub(super) fn draw_stamp(layer: &mut Pixmap, st: &Stamp, t: f32) -> bool {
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

/// Chalk texture: reduces alpha with noise fixed to positions.
pub(super) fn chalk_noise(layer: &mut Pixmap) {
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

/// Reveals lines one after another from left to right.
pub(super) fn draw_block(layer: &mut Pixmap, b: &Block, t: f32) -> bool {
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

pub(super) fn draw_bullet(layer: &mut Pixmap, e: &Entry, color: [u8; 4], t: f32) -> bool {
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
