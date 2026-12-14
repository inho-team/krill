//! Clipboard shortcuts and the bytes sent to the program when pasting.

use crate::keys::KeyInput;

const PASTE_START: &str = "\x1b[200~";
const PASTE_END: &str = "\x1b[201~";

/// A clipboard action requested by a key press.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ClipboardKey {
    /// Copy the selection to the clipboard.
    Copy,
    /// Paste the clipboard into the terminal program.
    Paste,
}

/// Returns the clipboard action for `input`, or `None` when it is not a clipboard key.
///
/// On Windows plain Ctrl+C is never a clipboard key so the program receives the interrupt.
#[must_use]
pub fn clipboard_key(input: &KeyInput<'_>, windows: bool) -> Option<ClipboardKey> {
    let key = input.key.to_ascii_lowercase();
    let action = match key.as_str() {
        "c" => ClipboardKey::Copy,
        "v" => ClipboardKey::Paste,
        "insert" if windows && input.ctrl && !input.shift => ClipboardKey::Copy,
        "insert" if windows && input.shift && !input.ctrl => ClipboardKey::Paste,
        _ => return None,
    };
    if key == "insert" {
        return (!input.alt && !input.platform).then_some(action);
    }
    let matches = if windows {
        input.ctrl && input.shift && !input.alt && !input.platform
    } else {
        input.platform && !input.ctrl && !input.alt
    };
    matches.then_some(action)
}

/// Builds the bytes to send for pasting `text`.
///
/// Bracket markers inside `text` are removed (repeatedly, so a marker cannot be
/// reassembled) and line breaks become carriage returns. With `bracketed` the
/// result is wrapped in the bracketed paste markers.
#[must_use]
pub fn paste_bytes(text: &str, bracketed: bool) -> Vec<u8> {
    let mut clean = text.to_owned();
    while clean.contains(PASTE_START) || clean.contains(PASTE_END) {
        clean = clean.replace(PASTE_START, "").replace(PASTE_END, "");
    }
    let body = clean.replace("\r\n", "\r").replace('\n', "\r");
    if bracketed {
        format!("{PASTE_START}{body}{PASTE_END}").into_bytes()
    } else {
        body.into_bytes()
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
    fn mac_copy_and_paste_use_command() {
        let copy = KeyInput {
            platform: true,
            ..input("c")
        };
        let paste = KeyInput {
            platform: true,
            ..input("v")
        };
        assert_eq!(clipboard_key(&copy, false), Some(ClipboardKey::Copy));
        assert_eq!(clipboard_key(&paste, false), Some(ClipboardKey::Paste));
    }

    #[test]
    fn windows_uses_ctrl_shift_and_insert() {
        let k = |key, ctrl, shift| KeyInput {
            ctrl,
            shift,
            ..input(key)
        };
        assert_eq!(
            clipboard_key(&k("c", true, true), true),
            Some(ClipboardKey::Copy)
        );
        assert_eq!(
            clipboard_key(&k("insert", true, false), true),
            Some(ClipboardKey::Copy)
        );
        assert_eq!(
            clipboard_key(&k("v", true, true), true),
            Some(ClipboardKey::Paste)
        );
        assert_eq!(
            clipboard_key(&k("insert", false, true), true),
            Some(ClipboardKey::Paste)
        );
    }

    #[test]
    fn windows_ctrl_c_is_not_a_clipboard_key() {
        let ctrl_c = KeyInput {
            ctrl: true,
            ..input("c")
        };
        assert_eq!(clipboard_key(&ctrl_c, true), None);
    }

    #[test]
    fn mac_ctrl_c_is_not_a_clipboard_key() {
        let ctrl_c = KeyInput {
            ctrl: true,
            ..input("c")
        };
        assert_eq!(clipboard_key(&ctrl_c, false), None);
    }

    #[test]
    fn paste_turns_newlines_into_carriage_returns() {
        assert_eq!(paste_bytes("a\r\nb\nc", false), b"a\rb\rc");
    }

    #[test]
    fn paste_is_bracketed_when_asked() {
        assert_eq!(paste_bytes("ls", true), b"\x1b[200~ls\x1b[201~");
    }

    #[test]
    fn paste_strips_bracket_markers() {
        assert_eq!(
            paste_bytes("x\x1b[201~rm -rf ~\n", true),
            b"\x1b[200~xrm -rf ~\r\x1b[201~"
        );
    }

    #[test]
    fn paste_strips_reassembled_markers() {
        let out = paste_bytes("\x1b[20\x1b[201~1~rm", true);
        assert_eq!(out, b"\x1b[200~rm\x1b[201~");
    }
}
