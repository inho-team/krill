use noise::{NoiseFn, Perlin};
use tiny_skia::Pixmap;

/// Applies ease-in and ease-out to progress u.
pub fn ease(u: f32) -> f32 {
    let u = u.clamp(0.0, 1.0);
    if u < 0.5 {
        4.0 * u * u * u
    } else {
        1.0 - (-2.0 * u + 2.0).powi(3) / 2.0
    }
}

/// Applies interpolation that slightly overshoots the end and comes back to progress u.
pub fn ease_out_back(u: f32) -> f32 {
    let u = u.clamp(0.0, 1.0);
    let c1 = 1.70158;
    let c3 = c1 + 1.0;
    1.0 + c3 * (u - 1.0).powi(3) + c1 * (u - 1.0).powi(2)
}

/// Progress from 0 to 1 as t goes through [a,b]
pub fn prog(t: f32, a: f32, b: f32) -> f32 {
    ((t - a) / (b - a)).clamp(0.0, 1.0)
}

/// Fade in/out alpha
pub fn window(t: f32, a: f32, b: f32, f: f32) -> f32 {
    prog(t, a, a + f).min(1.0 - prog(t, b - f, b))
}

/// Adds noise set by the frame number to every 2×2 pixels of pm, with amplitude amp.
pub fn grain(pm: &mut Pixmap, frame: u32, amp: f32) {
    const CELL_PX: usize = 2;
    const RGBA_BYTES: usize = 4;
    let width_px = pm.width() as usize;
    let row_bytes = width_px * RGBA_BYTES;
    let cell_stride = width_px / CELL_PX;
    let frame_seed = frame.wrapping_mul(0x85EB_CA77);
    for (y, rows) in pm.data_mut().chunks_mut(CELL_PX * row_bytes).enumerate() {
        let (top, bottom) = rows.split_at_mut(row_bytes);
        let mut lower_cells = bottom.chunks_mut(CELL_PX * RGBA_BYTES);
        for (x, upper) in top.chunks_mut(CELL_PX * RGBA_BYTES).enumerate() {
            let cell = (y * cell_stride + x) as u32;
            let mut h = cell.wrapping_mul(0x9E37_79B1) ^ frame_seed;
            h ^= h >> 15;
            h = h.wrapping_mul(0x2C1B_3C6D);
            h ^= h >> 12;
            h = h.wrapping_mul(0x297A_2D39);
            h ^= h >> 15;
            let noise = (h as f32 / u32::MAX as f32 - 0.5) * 2.0 * amp;
            for row in [upper, lower_cells.next().unwrap_or_default()] {
                for pixel in row.as_chunks_mut::<RGBA_BYTES>().0 {
                    let alpha = pixel[3];
                    *pixel = pixel.map(|channel| (channel as f32 + noise) as u8);
                    pixel[3] = alpha;
                }
            }
        }
    }
}

/// Camera shake. Returns (dx, dy) in px, moved about 2px by low-frequency Perlin noise.
pub fn shake(t: f32) -> (f32, f32) {
    let p = Perlin::new(7);
    let t = t as f64 * 0.7;
    (
        (p.get([t, 0.3]) * 2.4) as f32,
        (p.get([t, 5.1]) * 1.8) as f32,
    )
}

/// Returns the anchor coordinates of the source text and whether it is right-aligned, from the screen size and text height text_h.
pub fn source_anchor(size: (u32, u32), text_h: f32) -> (f32, f32, bool) {
    let (w, h) = (size.0 as f32, size.1 as f32);
    let s = w.min(h) / 1080.0;
    if w < h {
        (80.0 * s, h - 80.0 * s - text_h, false)
    } else {
        (w - 96.0 * s, 36.0 * s, true)
    }
}

/// Default exit fade after `until` (seconds). Shared by map labels, board items and overlays.
pub const EXIT_FADE: f32 = 0.4;

/// Shared enter and exit alpha: 0→1 over `fade_in` seconds from `at`, and with `until`, 1→0 over `fade_out` seconds from that time.
/// When `fade_in` is 0 it is 1 right at `at`.
pub fn presence(t: f32, at: f32, fade_in: f32, until: Option<f32>, fade_out: f32) -> f32 {
    let up = if fade_in > 0.0 {
        prog(t, at, at + fade_in)
    } else if t >= at {
        1.0
    } else {
        0.0
    };
    up * exit_alpha(t, until, fade_out)
}

/// Exit alpha only: 1 without `until`; with it, 1→0 over `fade_out` seconds from that time.
pub fn exit_alpha(t: f32, until: Option<f32>, fade_out: f32) -> f32 {
    match until {
        Some(u) if fade_out > 0.0 => 1.0 - prog(t, u, u + fade_out),
        Some(u) => {
            if t >= u {
                0.0
            } else {
                1.0
            }
        }
        None => 1.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Adds grain for the frame number and amplitude amp to pm with the original per-pixel calculation.
    fn reference_grain(pm: &mut Pixmap, frame: u32, amp: f32) {
        let w = pm.width() as usize;
        for (i, px) in pm.data_mut().chunks_exact_mut(4).enumerate() {
            let cell = ((i / w) / 2 * (w / 2) + (i % w) / 2) as u32;
            let mut h = cell.wrapping_mul(0x9E37_79B1) ^ frame.wrapping_mul(0x85EB_CA77);
            h ^= h >> 15;
            h = h.wrapping_mul(0x2C1B_3C6D);
            h ^= h >> 12;
            h = h.wrapping_mul(0x297A_2D39);
            h ^= h >> 15;
            let n = (h as f32 / u32::MAX as f32 - 0.5) * 2.0 * amp;
            for c in px.iter_mut().take(3) {
                *c = (*c as f32 + n).clamp(0.0, 255.0) as u8;
            }
        }
    }

    /// Compares every byte, including alpha, for even and odd sizes and single-row screens.
    #[test]
    fn grain_matches_per_pixel_reference() {
        for (width, height) in [(1, 5), (5, 1), (4, 4), (5, 4), (4, 5), (7, 5)] {
            for (frame, amp) in [(0, 0.0), (1, 2.75), (u32::MAX, 300.0)] {
                let mut actual = Pixmap::new(width, height).unwrap();
                for (index, byte) in actual.data_mut().iter_mut().enumerate() {
                    *byte = (index * 73) as u8;
                }
                let mut expected = actual.clone();
                reference_grain(&mut expected, frame, amp);
                grain(&mut actual, frame, amp);
                assert_eq!(actual.data(), expected.data(), "{width}×{height}, {frame}");
            }
        }
    }
}
