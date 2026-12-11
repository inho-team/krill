use super::replay;

// The TUI leaves spaces unwritten, then repairs individual characters in place.
const CLAUDE: &[u8] =
    b"wth\x1b[1Ca\x1b[1Cpoiner\x1b[1Clie\x1b[1H\x1b[2Kwith\x1b[1Ca\x1b[1Cpointer\x1b[1Clinx\x1b[1De";
// Absolute placement and synchronized draw commands without line separators.
const CODEX: &[u8] =
    b"primary history\x1b[?1049h\x1b[?2026h\x1b[1;1HCodex\x1b[3;4Hready   \x1b[?2026l";

#[test]
fn claude_cursor_forward_and_redraw_preserve_spaces() {
    let page = replay(CLAUDE, 6, 40, 10).unwrap();
    assert_eq!(page.lines, ["with a pointer line"]);
}

#[test]
fn codex_synchronized_alternate_screen_uses_positioned_rows() {
    let page = replay(CODEX, 6, 40, 10).unwrap();
    assert_eq!(page.lines, ["Codex", "", "   ready"]);

    let mut pending = CODEX.to_vec();
    pending.extend_from_slice(b"\x1b[?2026h\x1b[2J\x1b[1;1Hunfinished");
    let page = replay(&pending, 6, 40, 10).unwrap();
    assert_eq!(page.lines, ["Codex", "", "   ready"]);
    pending.extend_from_slice(b"\x1b[?2026l");
    assert_eq!(replay(&pending, 6, 40, 10).unwrap().lines, ["unfinished"]);
    pending.extend_from_slice(b"\x1b[?1049l");
    assert_eq!(
        replay(&pending, 6, 40, 10).unwrap().lines,
        ["primary history"]
    );
}

#[test]
fn primary_history_and_screen_respect_requested_limit() {
    let bytes = b"a\r\nb\r\nc\r\nd\r\ne\r\nf\r\ng\r\nh\r\n";
    let page = replay(bytes, 3, 8, 7).unwrap();
    assert_eq!(page.lines, ["b", "c", "d", "e", "f", "g", "h"]);
    assert!(page.limited);
    let page = replay(bytes, 3, 8, 20).unwrap();
    assert_eq!(page.lines, ["a", "b", "c", "d", "e", "f", "g", "h"]);
    assert!(!page.limited);
}

#[test]
fn scroll_regions_and_wide_characters_use_terminal_cells() {
    let bytes = "\x1b[1;1Htop\x1b[5;1Hbottom\x1b[2;4r\x1b[2;1Hgone\r\n中\x1b[1C!\r\nnext\r\nlast";
    let page = replay(bytes.as_bytes(), 5, 15, 10).unwrap();
    assert_eq!(page.lines, ["top", "中 !", "next", "last", "bottom"]);
}

#[test]
fn rejects_geometry_that_would_overallocate() {
    assert!(replay(b"", u16::MAX, u16::MAX, 120).is_none());
}
