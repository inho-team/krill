//! Translation of key presses into bytes for the terminal program.

/// A key press, independent of the UI toolkit.
#[derive(Clone, Copy, Debug, Default)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "each modifier key is pressed independently"
)]
pub struct KeyInput<'a> {
    /// Key name such as `a`, `enter` or `up`.
    pub key: &'a str,
    /// Text the key produces with the current layout and modifiers.
    pub key_char: Option<&'a str>,
    /// Control modifier.
    pub ctrl: bool,
    /// Alt or Option modifier.
    pub alt: bool,
    /// Shift modifier.
    pub shift: bool,
    /// Command (macOS) or Windows key modifier, reserved for app shortcuts.
    pub platform: bool,
}

/// Returns the bytes to send for `input`, or `None` when the terminal ignores it.
///
/// `app_cursor` selects the application cursor sequences for arrow keys.
#[must_use]
pub fn encode(input: &KeyInput<'_>, app_cursor: bool) -> Option<Vec<u8>> {
    if input.platform {
        return None;
    }
    let bytes = named(input, app_cursor)
        .map(<[u8]>::to_vec)
        .or_else(|| control(input))
        .or_else(|| text(input))?;
    if input.alt && !input.ctrl && !bytes.starts_with(b"\x1b") {
        let mut prefixed = Vec::with_capacity(bytes.len() + 1);
        prefixed.push(0x1b);
        prefixed.extend_from_slice(&bytes);
        return Some(prefixed);
    }
    Some(bytes)
}

fn named(input: &KeyInput<'_>, app_cursor: bool) -> Option<&'static [u8]> {
    let arrow = |normal: &'static [u8], app: &'static [u8]| if app_cursor { app } else { normal };
    Some(match input.key {
        "enter" => b"\r",
        "backspace" => b"\x7f",
        "tab" if input.shift => b"\x1b[Z",
        "tab" => b"\t",
        "escape" => b"\x1b",
        "up" => arrow(b"\x1b[A", b"\x1bOA"),
        "down" => arrow(b"\x1b[B", b"\x1bOB"),
        "right" => arrow(b"\x1b[C", b"\x1bOC"),
        "left" => arrow(b"\x1b[D", b"\x1bOD"),
        "home" => b"\x1b[H",
        "end" => b"\x1b[F",
        "pageup" => b"\x1b[5~",
        "pagedown" => b"\x1b[6~",
        "delete" => b"\x1b[3~",
        _ => return None,
    })
}

fn control(input: &KeyInput<'_>) -> Option<Vec<u8>> {
    if !input.ctrl {
        return None;
    }
    let byte = match input.key {
        "space" | "@" | "2" => 0x00,
        "[" => 0x1b,
        "\\" => 0x1c,
        "]" => 0x1d,
        "^" | "6" => 0x1e,
        "_" | "-" => 0x1f,
        key => match key.as_bytes() {
            &[letter] if letter.is_ascii_alphabetic() => letter.to_ascii_lowercase() & 0x1f,
            _ => return None,
        },
    };
    Some(vec![byte])
}

fn text(input: &KeyInput<'_>) -> Option<Vec<u8>> {
    let text = match input.key_char {
        Some(text) => text,
        None if input.key == "space" => " ",
        None => return None,
    };
    (!text.is_empty()).then(|| text.as_bytes().to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(key: &str) -> KeyInput<'_> {
        KeyInput {
            key,
            ..KeyInput::default()
        }
    }

    fn send(input: &KeyInput<'_>) -> Option<Vec<u8>> {
        encode(input, false)
    }

    #[test]
    fn enter_backspace_tab_escape() {
        assert_eq!(send(&key("enter")).unwrap(), b"\r");
        assert_eq!(send(&key("backspace")).unwrap(), [0x7f]);
        assert_eq!(send(&key("tab")).unwrap(), b"\t");
        assert_eq!(send(&key("escape")).unwrap(), [0x1b]);
    }

    #[test]
    fn shift_tab_is_backtab() {
        let input = KeyInput {
            shift: true,
            ..key("tab")
        };
        assert_eq!(send(&input).unwrap(), b"\x1b[Z");
    }

    #[test]
    fn arrows_follow_cursor_mode() {
        assert_eq!(encode(&key("up"), false).unwrap(), b"\x1b[A");
        assert_eq!(encode(&key("up"), true).unwrap(), b"\x1bOA");
        assert_eq!(encode(&key("left"), true).unwrap(), b"\x1bOD");
    }

    #[test]
    fn home_end_page_delete() {
        assert_eq!(send(&key("home")).unwrap(), b"\x1b[H");
        assert_eq!(send(&key("end")).unwrap(), b"\x1b[F");
        assert_eq!(send(&key("pageup")).unwrap(), b"\x1b[5~");
        assert_eq!(send(&key("pagedown")).unwrap(), b"\x1b[6~");
        assert_eq!(send(&key("delete")).unwrap(), b"\x1b[3~");
    }

    #[test]
    fn ctrl_letter_is_control_byte() {
        let ctrl = |name| KeyInput {
            ctrl: true,
            ..key(name)
        };
        assert_eq!(send(&ctrl("c")).unwrap(), [0x03]);
        assert_eq!(send(&ctrl("C")).unwrap(), [0x03]);
        assert_eq!(send(&ctrl("[")).unwrap(), [0x1b]);
        assert_eq!(send(&ctrl("space")).unwrap(), [0x00]);
    }

    #[test]
    fn alt_prefixes_escape() {
        let input = KeyInput {
            alt: true,
            key_char: Some("b"),
            ..key("b")
        };
        assert_eq!(send(&input).unwrap(), b"\x1bb");
    }

    #[test]
    fn printable_uses_key_char() {
        let shifted = KeyInput {
            shift: true,
            key_char: Some("A"),
            ..key("a")
        };
        assert_eq!(send(&shifted).unwrap(), b"A");
        let hangul = KeyInput {
            key_char: Some("가"),
            ..key("r")
        };
        assert_eq!(send(&hangul).unwrap(), "가".as_bytes());
        assert_eq!(send(&key("space")).unwrap(), b" ");
    }

    #[test]
    fn platform_shortcut_is_not_sent() {
        let input = KeyInput {
            platform: true,
            key_char: Some("c"),
            ..key("c")
        };
        assert_eq!(send(&input), None);
        assert_eq!(send(&key("f13")), None);
    }
}
