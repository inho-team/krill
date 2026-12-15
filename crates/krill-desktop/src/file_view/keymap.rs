//! Editor keys: which command a key press means, on macOS and elsewhere.

use super::editing::{Motion, Unit};
use crate::keys::KeyInput;

/// What a key press asks the editor to do.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Command {
    /// Moves the caret; extends the selection when the flag is set.
    Move(Motion, bool),
    Newline,
    Tab,
    Backspace(Unit),
    Delete(Unit),
    /// Drops the selection, keeping the caret.
    Collapse,
    SelectAll,
    Copy,
    Cut,
    Paste,
    Undo,
    Redo,
    Save,
    /// Opens the find bar.
    Find,
    /// Goes to the next match, or the previous one when the flag is clear.
    FindStep(bool),
}

/// Returns the command for `input`, or `None` for keys the editor leaves alone.
///
/// Typed text is not a command: it arrives through the input handler, which also
/// carries IME composition. `mac` picks Command-based shortcuts over Control ones.
pub(crate) fn command(input: &KeyInput<'_>, mac: bool) -> Option<Command> {
    // Control on macOS belongs to the system and terminal-style bindings.
    if mac && input.ctrl {
        return None;
    }
    let secondary = if mac { input.platform } else { input.ctrl };
    if !mac && input.platform {
        return None;
    }
    if secondary && let Some(command) = shortcut(input.key, input.shift, mac) {
        return Some(command);
    }
    let word = if mac { input.alt } else { input.ctrl };
    let held = match (secondary, mac) {
        (false, _) => Secondary::Up,
        (true, true) => Secondary::Command,
        (true, false) => Secondary::Control,
    };
    edit_key(input, word, held == Secondary::Command).or_else(|| motion_key(input, word, held))
}

/// Whether `input` asks for completion: ⌃Space, or ⌥Esc on macOS, where ⌃Space
/// often switches the input source.
pub(crate) fn completion_trigger(input: &KeyInput<'_>, mac: bool) -> bool {
    let space = input.key == "space" && input.ctrl && !input.alt && !input.platform;
    let escape = mac && input.key == "escape" && input.alt && !input.ctrl && !input.platform;
    !input.shift && (space || escape)
}

/// Whether `input` asks to go to the definition at the caret: F12 alone.
pub(crate) fn definition_key(input: &KeyInput<'_>) -> bool {
    input.key == "f12" && !(input.ctrl || input.alt || input.platform || input.shift)
}

/// Whether the shortcut modifier is held and which one it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Secondary {
    Up,
    /// Command on macOS, which also moves to line and document ends with the arrows.
    Command,
    /// Control elsewhere.
    Control,
}

fn shortcut(key: &str, shift: bool, mac: bool) -> Option<Command> {
    Some(match key.to_ascii_lowercase().as_str() {
        "a" => Command::SelectAll,
        "c" => Command::Copy,
        "x" => Command::Cut,
        "v" => Command::Paste,
        "s" => Command::Save,
        // Shift+F belongs to the project search of the window.
        "f" if !shift => Command::Find,
        "g" => Command::FindStep(!shift),
        "z" if shift => Command::Redo,
        "z" => Command::Undo,
        "y" if !mac => Command::Redo,
        _ => return None,
    })
}

fn edit_key(input: &KeyInput<'_>, word: bool, line: bool) -> Option<Command> {
    let unit = if line {
        Unit::Line
    } else if word {
        Unit::Word
    } else {
        Unit::Char
    };
    Some(match input.key {
        "enter" if !word && !line => Command::Newline,
        "tab" if !input.shift && !word && !line => Command::Tab,
        "backspace" => Command::Backspace(unit),
        "delete" => Command::Delete(unit),
        "escape" => Command::Collapse,
        _ => return None,
    })
}

fn motion_key(input: &KeyInput<'_>, word: bool, held: Secondary) -> Option<Command> {
    let ends = held == Secondary::Command;
    let secondary = held != Secondary::Up;
    let motion = match input.key {
        "left" if ends => Motion::LineStart,
        "right" if ends => Motion::LineEnd,
        "left" if word => Motion::WordLeft,
        "right" if word => Motion::WordRight,
        "left" => Motion::Left,
        "right" => Motion::Right,
        "up" if ends => Motion::DocStart,
        "down" if ends => Motion::DocEnd,
        "up" => Motion::Up,
        "down" => Motion::Down,
        "home" if secondary => Motion::DocStart,
        "end" if secondary => Motion::DocEnd,
        "home" => Motion::LineStart,
        "end" => Motion::LineEnd,
        "pageup" => Motion::PageUp(0),
        "pagedown" => Motion::PageDown(0),
        _ => return None,
    };
    Some(Command::Move(motion, input.shift))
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

    fn mac(input: &KeyInput<'_>) -> Option<Command> {
        command(input, true)
    }

    #[test]
    fn mac_command_and_option_keys() {
        let cmd = |name| KeyInput {
            platform: true,
            ..key(name)
        };
        let opt = |name| KeyInput {
            alt: true,
            ..key(name)
        };
        assert_eq!(
            mac(&cmd("left")),
            Some(Command::Move(Motion::LineStart, false))
        );
        assert_eq!(
            mac(&cmd("down")),
            Some(Command::Move(Motion::DocEnd, false))
        );
        assert_eq!(
            mac(&opt("right")),
            Some(Command::Move(Motion::WordRight, false))
        );
        assert_eq!(mac(&opt("backspace")), Some(Command::Backspace(Unit::Word)));
        assert_eq!(mac(&cmd("backspace")), Some(Command::Backspace(Unit::Line)));
        assert_eq!(mac(&cmd("s")), Some(Command::Save));
        assert_eq!(mac(&cmd("z")), Some(Command::Undo));
        let redo = KeyInput {
            shift: true,
            ..cmd("z")
        };
        assert_eq!(mac(&redo), Some(Command::Redo));
        // Keys the editor does not own go on to the app.
        assert_eq!(mac(&cmd("w")), None);
        assert_eq!(mac(&cmd("enter")), None);
        let ctrl = KeyInput {
            ctrl: true,
            ..key("a")
        };
        assert_eq!(mac(&ctrl), None);
    }

    #[test]
    fn 찾기_단축키는_편집기가_받고_shift_f는_창에_남긴다() {
        let cmd = |name, shift| KeyInput {
            platform: true,
            shift,
            ..key(name)
        };
        assert_eq!(mac(&cmd("f", false)), Some(Command::Find));
        assert_eq!(mac(&cmd("g", false)), Some(Command::FindStep(true)));
        assert_eq!(mac(&cmd("g", true)), Some(Command::FindStep(false)));
        assert_eq!(mac(&cmd("f", true)), None);
        let ctrl = KeyInput {
            ctrl: true,
            ..key("f")
        };
        assert_eq!(command(&ctrl, false), Some(Command::Find));
    }

    #[test]
    fn 자동_완성과_정의_이동_키는_편집_명령과_겹치지_않는다() {
        let ctrl_space = KeyInput {
            ctrl: true,
            ..key("space")
        };
        let alt_escape = KeyInput {
            alt: true,
            ..key("escape")
        };
        assert!(completion_trigger(&ctrl_space, true));
        assert!(completion_trigger(&ctrl_space, false));
        assert!(completion_trigger(&alt_escape, true));
        assert!(!completion_trigger(&alt_escape, false));
        assert!(!completion_trigger(&key("space"), true));
        assert!(definition_key(&key("f12")));
        let shifted = KeyInput {
            shift: true,
            ..key("f12")
        };
        assert!(!definition_key(&shifted));
        // None of them is an editor command, so they cannot clash.
        assert_eq!(command(&ctrl_space, true), None);
        assert_eq!(command(&ctrl_space, false), None);
        assert_eq!(command(&key("f12"), true), None);
    }

    #[test]
    fn shift_extends_and_plain_keys_edit() {
        let shifted = KeyInput {
            shift: true,
            ..key("end")
        };
        assert_eq!(mac(&shifted), Some(Command::Move(Motion::LineEnd, true)));
        assert_eq!(
            mac(&key("pagedown")),
            Some(Command::Move(Motion::PageDown(0), false))
        );
        assert_eq!(mac(&key("enter")), Some(Command::Newline));
        assert_eq!(mac(&key("tab")), Some(Command::Tab));
        let back_tab = KeyInput {
            shift: true,
            ..key("tab")
        };
        assert_eq!(mac(&back_tab), None);
        assert_eq!(mac(&key("delete")), Some(Command::Delete(Unit::Char)));
        // Letters are text, not commands.
        assert_eq!(mac(&key("a")), None);
    }

    #[test]
    fn windows_uses_control() {
        let ctrl = |name| KeyInput {
            ctrl: true,
            ..key(name)
        };
        assert_eq!(
            command(&ctrl("left"), false),
            Some(Command::Move(Motion::WordLeft, false))
        );
        assert_eq!(
            command(&ctrl("home"), false),
            Some(Command::Move(Motion::DocStart, false))
        );
        assert_eq!(
            command(&ctrl("backspace"), false),
            Some(Command::Backspace(Unit::Word))
        );
        assert_eq!(command(&ctrl("y"), false), Some(Command::Redo));
        assert_eq!(command(&ctrl("v"), false), Some(Command::Paste));
        assert_eq!(
            command(&key("home"), false),
            Some(Command::Move(Motion::LineStart, false))
        );
    }
}
