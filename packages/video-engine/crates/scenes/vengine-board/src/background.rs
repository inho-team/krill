//! Background and ink colors of the board

use super::*;

fn luminance(c: [u8; 4]) -> f32 {
    (0.2126 * c[0] as f32 + 0.7152 * c[1] as f32 + 0.0722 * c[2] as f32) / 255.0
}

/// Darkens bright colors that cannot be seen on white by 40%.
pub(super) fn for_white(c: [u8; 4]) -> [u8; 4] {
    if luminance(c) > 0.6 {
        [
            (c[0] as f32 * 0.6) as u8,
            (c[1] as f32 * 0.6) as u8,
            (c[2] as f32 * 0.6) as u8,
            255,
        ]
    } else {
        c
    }
}

pub(super) fn ink_color(style: Style, theme: &Theme, ink: Ink) -> [u8; 4] {
    let c = &theme.color;
    match (style, ink) {
        (Style::White, Ink::W) => MARKER_INK,
        (Style::Chalk, Ink::W) => CHALK_INK,
        (Style::White, Ink::Y) => for_white(c.accent),
        (Style::Chalk, Ink::Y) => c.accent,
        (Style::Flat, Ink::W) => c.ink,
        (Style::Flat, Ink::Y) => c.accent,
        (Style::Paper, Ink::W) => {
            if luminance(c.bg) < 0.3 {
                c.bg
            } else {
                PAPER_INK
            }
        }
        (Style::News, Ink::W) => NEWS_INK,
        (Style::Paper | Style::News, Ink::Y) => for_white(c.accent),
        (Style::Blueprint, Ink::W) => BLUEPRINT_INK,
        (Style::Blueprint, Ink::Y) => BLUEPRINT_Y,
        (Style::Blueprint, Ink::R) => BLUEPRINT_R,
        (_, Ink::R) => RED,
        (st, Ink::G) if st.light() => for_white(c.muted),
        (_, Ink::G) => c.muted,
    }
}

/// A 0–1 value set only by position (independent of the frame)
pub(super) fn hash01(x: u32, y: u32) -> f32 {
    let mut h = x.wrapping_mul(0x9E37_79B1) ^ y.wrapping_mul(0x85EB_CA77);
    h ^= h >> 15;
    h = h.wrapping_mul(0x2C1B_3C6D);
    h ^= h >> 12;
    h = h.wrapping_mul(0x297A_2D39);
    h ^= h >> 15;
    h as f32 / u32::MAX as f32
}

pub(super) fn make_bg(style: Style, (w, h): (u32, u32), theme: &Theme) -> Result<Pixmap> {
    let theme_bg = theme.color.bg;
    if style == Style::Paper {
        if let Some(p) = theme.book.paper.as_deref() {
            return vengine_core::book::load_png_cover(p, (w, h)).ok_or_else(|| {
                Error::Scene(format!(
                    "board scene: could not read the paper texture: {}",
                    p.display()
                ))
            });
        }
    }
    let mut bg = Pixmap::new(w, h).ok_or_else(|| Error::Scene("board scene: size is 0".into()))?;
    match style {
        Style::White => bg.fill(Color::from_rgba8(
            WHITEBOARD_BG[0],
            WHITEBOARD_BG[1],
            WHITEBOARD_BG[2],
            255,
        )),
        Style::Flat => bg.fill(Color::from_rgba8(
            theme_bg[0],
            theme_bg[1],
            theme_bg[2],
            255,
        )),
        Style::Paper => {
            let (cx, cy) = (w as f32 / 2.0, h as f32 / 2.0);
            for (i, p) in bg.data_mut().chunks_exact_mut(4).enumerate() {
                let (x, y) = (i as u32 % w, i as u32 / w);
                let blot = (hash01(x / 9, y / 9) - 0.5) * 7.0
                    + (hash01(x / 3 + 7, y / 3 + 11) - 0.5) * 4.0;
                let fine = (hash01(x, y) - 0.5) * 5.0;
                let d = (((x as f32 - cx) / cx).powi(2) + ((y as f32 - cy) / cy).powi(2)).sqrt();
                let shade = 26.0 * (d - 0.55).max(0.0).powi(2);
                for k in 0..3 {
                    p[k] = (PAPER_BG[k] as f32 + blot + fine - shade).clamp(0.0, 255.0) as u8;
                }
                p[3] = 255;
            }
        }
        Style::News => {
            let s = h as f32 / 1080.0;
            let (top1, top2, bot) = (
                (26.0 * s) as u32,
                (34.0 * s) as u32,
                h.saturating_sub((30.0 * s) as u32),
            );
            let (lw, thin) = ((3.0 * s).max(1.0) as u32, (1.5 * s).max(1.0) as u32);
            let (cx, cy) = (w as f32 / 2.0, h as f32 / 2.0);
            for (i, p) in bg.data_mut().chunks_exact_mut(4).enumerate() {
                let (x, y) = (i as u32 % w, i as u32 / w);
                let n = (hash01(x, y) - 0.5) * 10.0 + (hash01(x / 5, y / 2) - 0.5) * 4.0;
                let rule = (y >= top1 && y < top1 + lw)
                    || (y >= top2 && y < top2 + thin)
                    || (y >= bot && y < bot + thin);
                let d = (((x as f32 - cx) / cx).powi(2) + ((y as f32 - cy) / cy).powi(2)).sqrt();
                let age = 30.0 * (d - 0.6).max(0.0).powi(2);
                let base = if rule { NEWS_RULE } else { NEWS_BG };
                for k in 0..3 {
                    let yellow = if k == 2 { age * 1.6 } else { age * 0.6 };
                    p[k] = (base[k] as f32 + n - yellow).clamp(0.0, 255.0) as u8;
                }
                p[3] = 255;
            }
        }
        Style::Blueprint => {
            let s = h as f32 / 1080.0;
            let (minor, major) = ((36.0 * s).max(4.0) as u32, (180.0 * s).max(20.0) as u32);
            let lw = (1.5 * s).max(1.0) as u32;
            for (i, p) in bg.data_mut().chunks_exact_mut(4).enumerate() {
                let (x, y) = (i as u32 % w, i as u32 / w);
                let on = |m: u32| x % m < lw || y % m < lw;
                let lift = if on(major) {
                    34.0
                } else if on(minor) {
                    14.0
                } else {
                    0.0
                };
                let n = (hash01(x, y) - 0.5) * 6.0;
                for k in 0..3 {
                    p[k] = (BLUEPRINT_BG[k] as f32 + lift + n).clamp(0.0, 255.0) as u8;
                }
                p[3] = 255;
            }
        }
        Style::Chalk => {
            for (i, p) in bg.data_mut().chunks_exact_mut(4).enumerate() {
                let (x, y) = (i as u32 % w, i as u32 / w);
                let n = (hash01(x, y) - 0.5) * 12.0;
                for k in 0..3 {
                    p[k] = (CHALKBOARD_BG[k] as f32 + n).clamp(0.0, 255.0) as u8;
                }
                p[3] = 255;
            }
        }
    }
    Ok(bg)
}
