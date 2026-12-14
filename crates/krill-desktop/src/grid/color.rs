//! Terminal color resolution to 24-bit RGB.

/// A 24-bit color stored as `0xRRGGBB`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Rgb(pub u32);

/// Default foreground color.
pub const FOREGROUND: Rgb = Rgb(crate::theme::TEXT);
/// Default background color.
pub const BACKGROUND: Rgb = Rgb(crate::theme::BG);

const ANSI: [u32; 16] = [
    0x0028_2a2e,
    0x00e0_6c75,
    0x0098_c379,
    0x00e5_c07b,
    0x0061_afef,
    0x00c6_78dd,
    0x0056_b6c2,
    0x00d8_d8d8,
    0x005c_6370,
    0x00ef_7f88,
    0x00a8_d68a,
    0x00f0_d08c,
    0x0074_bdf5,
    0x00d6_8ae8,
    0x0068_c8d4,
    0x00ff_ffff,
];

const CUBE_LEVELS: [u32; 6] = [0, 95, 135, 175, 215, 255];

/// Resolves a vt100 color, using `fallback` for the terminal default.
#[must_use]
pub fn resolve(color: vt100::Color, fallback: Rgb) -> Rgb {
    match color {
        vt100::Color::Default => fallback,
        vt100::Color::Idx(index) => indexed(index),
        vt100::Color::Rgb(r, g, b) => Rgb(u32::from(r) << 16 | u32::from(g) << 8 | u32::from(b)),
    }
}

fn indexed(index: u8) -> Rgb {
    match index {
        0..=15 => Rgb(ANSI
            .get(usize::from(index))
            .copied()
            .unwrap_or(FOREGROUND.0)),
        16..=231 => {
            let cube = index - 16;
            let level = |step: u8| {
                CUBE_LEVELS
                    .get(usize::from(step))
                    .copied()
                    .unwrap_or_default()
            };
            Rgb(level(cube / 36) << 16 | level(cube / 6 % 6) << 8 | level(cube % 6))
        }
        232..=255 => {
            let gray = 8 + 10 * u32::from(index - 232);
            Rgb(gray << 16 | gray << 8 | gray)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_uses_fallback() {
        assert_eq!(resolve(vt100::Color::Default, BACKGROUND), BACKGROUND);
    }

    #[test]
    fn cube_and_gray_ramp_follow_xterm() {
        assert_eq!(resolve(vt100::Color::Idx(16), FOREGROUND), Rgb(0));
        assert_eq!(
            resolve(vt100::Color::Idx(231), FOREGROUND),
            Rgb(0x00ff_ffff)
        );
        assert_eq!(
            resolve(vt100::Color::Idx(196), FOREGROUND),
            Rgb(0x00ff_0000)
        );
        assert_eq!(
            resolve(vt100::Color::Idx(232), FOREGROUND),
            Rgb(0x0008_0808)
        );
        assert_eq!(
            resolve(vt100::Color::Idx(255), FOREGROUND),
            Rgb(0x00ee_eeee)
        );
    }

    #[test]
    fn truecolor_packs_channels() {
        assert_eq!(
            resolve(vt100::Color::Rgb(1, 2, 3), FOREGROUND),
            Rgb(0x0001_0203)
        );
    }
}
