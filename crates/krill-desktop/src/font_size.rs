//! Terminal font size shortcuts and the size arithmetic behind them.

use crate::keys::KeyInput;

/// Font size in points used when the app starts and after a reset.
pub const DEFAULT: f32 = 13.0;
/// Smallest allowed font size.
pub const MIN: f32 = 8.0;
/// Largest allowed font size.
pub const MAX: f32 = 32.0;
/// Amount one key press changes the size by.
pub const STEP: f32 = 1.0;

/// A font size action requested by a key press.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FontKey {
    /// Increase the size by one step.
    Bigger,
    /// Decrease the size by one step.
    Smaller,
    /// Return to [`DEFAULT`].
    Reset,
}

/// App-wide terminal font size that every terminal pane reads.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TerminalFont(pub f32);

impl gpui::Global for TerminalFont {}

/// Returns the font size action for `input`, or `None` when it is not a font key.
///
/// macOS uses Cmd and Windows uses Ctrl; other modifier combinations are ignored.
#[must_use]
pub fn font_key(input: &KeyInput<'_>, windows: bool) -> Option<FontKey> {
    let modifier_ok = if windows {
        input.ctrl && !input.alt && !input.platform
    } else {
        input.platform && !input.ctrl && !input.alt
    };
    if !modifier_ok {
        return None;
    }
    match input.key {
        "=" | "+" => Some(FontKey::Bigger),
        "-" => Some(FontKey::Smaller),
        "0" => Some(FontKey::Reset),
        _ => None,
    }
}

/// Returns the size after applying `key` to `size`, clamped to [`MIN`]..=[`MAX`].
#[must_use]
pub fn apply(size: f32, key: FontKey) -> f32 {
    match key {
        FontKey::Bigger => (size + STEP).clamp(MIN, MAX),
        FontKey::Smaller => (size - STEP).clamp(MIN, MAX),
        FontKey::Reset => DEFAULT,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(key: &str) -> KeyInput<'_> {
        KeyInput {
            key,
            ..KeyInput::default()
        }
    }

    #[test]
    fn font_keys_follow_platform_modifier() {
        let mac = KeyInput {
            platform: true,
            ..input("=")
        };
        assert_eq!(font_key(&mac, false), Some(FontKey::Bigger));
        let win = KeyInput {
            ctrl: true,
            ..input("-")
        };
        assert_eq!(font_key(&win, true), Some(FontKey::Smaller));
        let mac_ctrl = KeyInput {
            ctrl: true,
            ..input("=")
        };
        assert_eq!(font_key(&mac_ctrl, false), None);
        let reset = KeyInput {
            platform: true,
            ..input("0")
        };
        assert_eq!(font_key(&reset, false), Some(FontKey::Reset));
        assert_eq!(font_key(&input("="), false), None);
    }

    #[test]
    fn plus_also_enlarges() {
        let plus = KeyInput {
            platform: true,
            shift: true,
            ..input("+")
        };
        assert_eq!(font_key(&plus, false), Some(FontKey::Bigger));
    }

    #[test]
    fn font_size_clamps() {
        assert!((apply(MAX, FontKey::Bigger) - MAX).abs() < f32::EPSILON);
        assert!((apply(MIN, FontKey::Smaller) - MIN).abs() < f32::EPSILON);
        assert!((apply(20.0, FontKey::Reset) - DEFAULT).abs() < f32::EPSILON);
        assert!((apply(13.0, FontKey::Bigger) - 14.0).abs() < f32::EPSILON);
    }
}
