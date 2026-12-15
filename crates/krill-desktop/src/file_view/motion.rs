//! Caret movement over a [`Buffer`]: characters, words, lines, and display columns.

use super::buffer::{Buffer, Pos};
use super::lines::TAB_WIDTH;

/// What a character counts as when moving by words.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Class {
    Space,
    /// Letters (Hangul included), digits, and `_`.
    Word,
    Punct,
}

fn class(ch: char) -> Class {
    if ch.is_whitespace() {
        Class::Space
    } else if ch.is_alphanumeric() || ch == '_' {
        Class::Word
    } else {
        Class::Punct
    }
}

/// The position one character before `pos`, crossing to the previous line's end.
pub(crate) fn prev_char(buffer: &Buffer, pos: Pos) -> Pos {
    let line = buffer.line(pos.line);
    match line
        .get(..pos.col)
        .and_then(|before| before.chars().next_back())
    {
        Some(ch) => Pos::new(pos.line, pos.col - ch.len_utf8()),
        None if pos.line > 0 => Pos::new(pos.line - 1, buffer.line(pos.line - 1).len()),
        None => pos,
    }
}

/// The position one character after `pos`, crossing to the next line's start.
pub(crate) fn next_char(buffer: &Buffer, pos: Pos) -> Pos {
    let line = buffer.line(pos.line);
    match line.get(pos.col..).and_then(|after| after.chars().next()) {
        Some(ch) => Pos::new(pos.line, pos.col + ch.len_utf8()),
        None if pos.line + 1 < buffer.line_count() => Pos::new(pos.line + 1, 0),
        None => pos,
    }
}

/// The start of the word before `pos`, skipping spaces; at a line start, the previous line's end.
pub(crate) fn prev_word(buffer: &Buffer, pos: Pos) -> Pos {
    if pos.col == 0 {
        return prev_char(buffer, pos);
    }
    let before = buffer.line(pos.line).get(..pos.col).unwrap_or_default();
    let mut chars = before
        .char_indices()
        .rev()
        .skip_while(|(_, ch)| class(*ch) == Class::Space);
    let Some((mut col, first)) = chars.next() else {
        return Pos::new(pos.line, 0);
    };
    let kind = class(first);
    for (at, ch) in chars {
        if class(ch) != kind {
            break;
        }
        col = at;
    }
    Pos::new(pos.line, col)
}

/// The end of the word after `pos`, skipping spaces; at a line end, the next line's start.
pub(crate) fn next_word(buffer: &Buffer, pos: Pos) -> Pos {
    let line = buffer.line(pos.line);
    if pos.col >= line.len() {
        return next_char(buffer, pos);
    }
    let after = line.get(pos.col..).unwrap_or_default();
    let mut chars = after
        .char_indices()
        .skip_while(|(_, ch)| class(*ch) == Class::Space);
    let Some((at, first)) = chars.next() else {
        return Pos::new(pos.line, line.len());
    };
    let kind = class(first);
    let mut end = at + first.len_utf8();
    for (at, ch) in chars {
        if class(ch) != kind {
            break;
        }
        end = at + ch.len_utf8();
    }
    Pos::new(pos.line, pos.col + end)
}

/// The run of same-class characters around `pos`, for a double click.
pub(crate) fn word_at(buffer: &Buffer, pos: Pos) -> (Pos, Pos) {
    let line = buffer.line(pos.line);
    let at = line
        .get(pos.col..)
        .and_then(|after| after.chars().next())
        .or_else(|| line.get(..pos.col)?.chars().next_back());
    let Some(kind) = at.map(class) else {
        return (pos, pos);
    };
    let start = line
        .get(..pos.col)
        .unwrap_or_default()
        .char_indices()
        .rev()
        .take_while(|(_, ch)| class(*ch) == kind)
        .last()
        .map_or(pos.col, |(col, _)| col);
    let end = pos.col
        + line
            .get(pos.col..)
            .unwrap_or_default()
            .char_indices()
            .take_while(|(_, ch)| class(*ch) == kind)
            .last()
            .map_or(0, |(col, ch)| col + ch.len_utf8());
    (Pos::new(pos.line, start), Pos::new(pos.line, end))
}

/// Byte length of the leading spaces and tabs of `line`.
pub(crate) fn indent_len(line: &str) -> usize {
    line.len() - line.trim_start_matches([' ', '\t']).len()
}

/// The first non-blank column of the line, or column 0 when already there.
pub(crate) fn line_start(buffer: &Buffer, pos: Pos) -> Pos {
    let indent = indent_len(buffer.line(pos.line));
    Pos::new(pos.line, if pos.col == indent { 0 } else { indent })
}

/// The end of the line.
pub(crate) fn line_end(buffer: &Buffer, pos: Pos) -> Pos {
    Pos::new(pos.line, buffer.line(pos.line).len())
}

/// Whether `ch` takes two columns in a fixed-width font: Hangul, CJK, and most emoji.
fn is_wide(ch: char) -> bool {
    matches!(u32::from(ch),
        0x1100..=0x115F
        | 0x2E80..=0xA4CF
        | 0xAC00..=0xD7A3
        | 0xF900..=0xFAFF
        | 0xFE30..=0xFE4F
        | 0xFF00..=0xFF60
        | 0xFFE0..=0xFFE6
        | 0x1F300..=0x1F64F
        | 0x1F900..=0x1F9FF
        | 0x20000..=0x3FFFD)
}

fn advance(column: usize, ch: char) -> usize {
    match ch {
        '\t' => column + TAB_WIDTH - column % TAB_WIDTH,
        ch if is_wide(ch) => column + 2,
        _ => column + 1,
    }
}

/// The display column of byte `col` in `line`: tabs reach the next stop, wide characters count two.
pub(crate) fn display_col(line: &str, col: usize) -> usize {
    line.get(..col).unwrap_or(line).chars().fold(0, advance)
}

/// The byte column of `line` closest to display column `goal` without passing it.
pub(crate) fn col_at_display(line: &str, goal: usize) -> usize {
    let mut column = 0;
    for (at, ch) in line.char_indices() {
        let next = advance(column, ch);
        if next > goal {
            return at;
        }
        column = next;
    }
    line.len()
}

/// Moves `pos` by `lines` lines (negative is up), keeping display column `goal`.
///
/// Moving up from the first line goes to its start and down from the last line to its end.
pub(crate) fn vertical(buffer: &Buffer, pos: Pos, goal: usize, lines: isize) -> Pos {
    let last = buffer.line_count().saturating_sub(1);
    if lines < 0 && pos.line == 0 {
        return Pos::new(0, 0);
    }
    if lines > 0 && pos.line >= last {
        return line_end(buffer, Pos::new(last, 0));
    }
    let line = pos.line.saturating_add_signed(lines).min(last);
    Pos::new(line, col_at_display(buffer.line(line), goal))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn characters_cross_line_breaks_and_whole_code_points() {
        let buffer = Buffer::new("a😀\n한");
        assert_eq!(next_char(&buffer, Pos::new(0, 1)), Pos::new(0, 5));
        assert_eq!(next_char(&buffer, Pos::new(0, 5)), Pos::new(1, 0));
        assert_eq!(next_char(&buffer, Pos::new(1, 3)), Pos::new(1, 3));
        assert_eq!(prev_char(&buffer, Pos::new(1, 0)), Pos::new(0, 5));
        assert_eq!(prev_char(&buffer, Pos::new(0, 5)), Pos::new(0, 1));
        assert_eq!(prev_char(&buffer, Pos::new(0, 0)), Pos::new(0, 0));
    }

    #[test]
    fn words_include_korean_and_stop_at_punctuation() {
        let buffer = Buffer::new("let 이름_1 = foo.bar();");
        let at = |col| Pos::new(0, col);
        // The two syllables, `_`, and `1` are one word of 3 + 3 + 1 + 1 bytes starting at 4.
        assert_eq!(next_word(&buffer, at(3)), at(12));
        assert_eq!(prev_word(&buffer, at(12)), at(4));
        assert_eq!(next_word(&buffer, at(12)), at(14));
        assert_eq!(next_word(&buffer, at(18)), at(19));
        assert_eq!(prev_word(&buffer, at(19)), at(18));
        assert_eq!(prev_word(&buffer, at(4)), at(0));
        assert_eq!(word_at(&buffer, at(7)), (at(4), at(12)));
        assert_eq!(word_at(&buffer, at(12)), (at(12), at(13)));
    }

    #[test]
    fn word_moves_cross_line_ends() {
        let buffer = Buffer::new("ab  \n  cd");
        assert_eq!(next_word(&buffer, Pos::new(0, 2)), Pos::new(0, 4));
        assert_eq!(next_word(&buffer, Pos::new(0, 4)), Pos::new(1, 0));
        assert_eq!(next_word(&buffer, Pos::new(1, 0)), Pos::new(1, 4));
        assert_eq!(prev_word(&buffer, Pos::new(1, 2)), Pos::new(1, 0));
        assert_eq!(prev_word(&buffer, Pos::new(1, 0)), Pos::new(0, 4));
        assert_eq!(prev_word(&buffer, Pos::new(0, 4)), Pos::new(0, 0));
    }

    #[test]
    fn home_toggles_between_indent_and_column_zero() {
        let buffer = Buffer::new("    code");
        assert_eq!(line_start(&buffer, Pos::new(0, 8)), Pos::new(0, 4));
        assert_eq!(line_start(&buffer, Pos::new(0, 4)), Pos::new(0, 0));
        assert_eq!(line_start(&buffer, Pos::new(0, 0)), Pos::new(0, 4));
        assert_eq!(line_end(&buffer, Pos::new(0, 1)), Pos::new(0, 8));
    }

    #[test]
    fn vertical_moves_keep_the_display_column() {
        let buffer = Buffer::new("한글abc\n\tx\nabcdefgh");
        // Two wide syllables span four display columns, so byte 6 sits at column 4.
        assert_eq!(display_col(buffer.line(0), 6), 4);
        assert_eq!(display_col(buffer.line(1), 1), 4);
        assert_eq!(vertical(&buffer, Pos::new(0, 6), 4, 1), Pos::new(1, 1));
        assert_eq!(vertical(&buffer, Pos::new(1, 1), 4, 1), Pos::new(2, 4));
        assert_eq!(vertical(&buffer, Pos::new(2, 4), 3, -2), Pos::new(0, 3));
        assert_eq!(vertical(&buffer, Pos::new(0, 3), 3, -1), Pos::new(0, 0));
        assert_eq!(vertical(&buffer, Pos::new(2, 1), 1, 5), Pos::new(2, 8));
        assert_eq!(vertical(&buffer, Pos::new(0, 0), 1, 10), Pos::new(2, 1));
    }
}
