//! Editable document text kept as a list of lines.
//!
//! An edit touches only the lines it replaces, so typing in a long file never
//! copies the whole text. Columns are byte offsets on char boundaries here; the
//! protocol counts UTF-16 units, and [`Buffer::position`] converts.

use krill_protocol::text::{Change, Position, Range, byte_to_utf16};

/// A place in the text: a line and a byte column on a char boundary of that line.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) struct Pos {
    /// Zero-based line.
    pub(crate) line: usize,
    /// Byte offset in the line.
    pub(crate) col: usize,
}

impl Pos {
    /// Builds a position.
    pub(crate) const fn new(line: usize, col: usize) -> Self {
        Self { line, col }
    }
}

/// One applied replacement, kept so it can be undone and redone.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Edit {
    /// Where the replacement starts, before and after it.
    pub(crate) start: Pos,
    /// End of the replaced text before the edit.
    pub(crate) old_end: Pos,
    /// End of the inserted text after the edit.
    pub(crate) new_end: Pos,
    /// Text that was replaced, with the document's line break.
    pub(crate) removed: String,
    /// Text that was inserted, with the document's line break.
    pub(crate) inserted: String,
}

/// Document text split into lines without their line breaks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Buffer {
    /// Never empty: an empty document has one empty line.
    lines: Vec<String>,
    /// Line break used for inserted text: the document's first one, else LF.
    eol: &'static str,
}

impl Buffer {
    /// Splits `text` at LF, CRLF, and bare CR, as the daemon's line index does.
    pub(crate) fn new(text: &str) -> Self {
        let eol = match text.find(['\r', '\n']) {
            Some(at) if text.get(at..at + 2) == Some("\r\n") => "\r\n",
            Some(at) if text.get(at..=at) == Some("\r") => "\r",
            _ => "\n",
        };
        Self {
            lines: split_lines(text).into_iter().map(str::to_owned).collect(),
            eol,
        }
    }

    /// Number of lines, at least one.
    pub(crate) fn line_count(&self) -> usize {
        self.lines.len()
    }

    /// Text of `line` without its line break; empty past the end.
    pub(crate) fn line(&self, line: usize) -> &str {
        self.lines.get(line).map_or("", String::as_str)
    }

    /// The line break inserted text gets.
    #[cfg(test)]
    pub(crate) fn eol(&self) -> &'static str {
        self.eol
    }

    /// The position after the last character.
    pub(crate) fn end(&self) -> Pos {
        let line = self.lines.len().saturating_sub(1);
        Pos::new(line, self.line(line).len())
    }

    /// Moves `pos` inside the text and onto a char boundary.
    pub(crate) fn clamp(&self, pos: Pos) -> Pos {
        let line = pos.line.min(self.lines.len().saturating_sub(1));
        let text = self.line(line);
        Pos::new(line, text.floor_char_boundary(pos.col.min(text.len())))
    }

    /// The protocol position of `pos`, whose column counts UTF-16 units.
    pub(crate) fn position(&self, pos: Pos) -> Position {
        Position {
            line: u32::try_from(pos.line).unwrap_or(u32::MAX),
            character: byte_to_utf16(self.line(pos.line), pos.col),
        }
    }

    /// Text between `start` and `end`, with `sep` between lines.
    pub(crate) fn slice(&self, start: Pos, end: Pos, sep: &str) -> String {
        let (start, end) = ordered(self.clamp(start), self.clamp(end));
        if start.line == end.line {
            return self
                .line(start.line)
                .get(start.col..end.col)
                .unwrap_or_default()
                .to_owned();
        }
        let mut text = self
            .line(start.line)
            .get(start.col..)
            .unwrap_or_default()
            .to_owned();
        for line in start.line + 1..end.line {
            text.push_str(sep);
            text.push_str(self.line(line));
        }
        text.push_str(sep);
        text.push_str(self.line(end.line).get(..end.col).unwrap_or_default());
        text
    }

    /// The whole text with the document's line break.
    #[cfg(test)]
    pub(crate) fn text(&self) -> String {
        self.lines.join(self.eol)
    }

    /// Replaces the text between `start` and `end` with `text`.
    ///
    /// Line breaks in `text` become the document's line break. Returns the edit
    /// and the protocol change that does the same to the daemon's copy.
    pub(crate) fn replace(&mut self, start: Pos, end: Pos, text: &str) -> (Edit, Change) {
        let (start, old_end) = ordered(self.clamp(start), self.clamp(end));
        let range = Range {
            start: self.position(start),
            end: self.position(old_end),
        };
        let removed = self.slice(start, old_end, self.eol);
        let parts = split_lines(text);
        let inserted = parts.join(self.eol);
        let new_end = self.splice(start, old_end, &parts);
        let change = Change {
            range: Some(range),
            text: inserted.clone(),
        };
        let edit = Edit {
            start,
            old_end,
            new_end,
            removed,
            inserted,
        };
        (edit, change)
    }

    /// Puts `parts` (lines of the new text) in place of `start..end`; returns the new end.
    fn splice(&mut self, start: Pos, end: Pos, parts: &[&str]) -> Pos {
        let first = parts.first().copied().unwrap_or_default();
        if parts.len() <= 1 && start.line == end.line {
            if let Some(line) = self.lines.get_mut(start.line) {
                line.replace_range(start.col..end.col, first);
            }
            return Pos::new(start.line, start.col + first.len());
        }
        let tail = self
            .line(end.line)
            .get(end.col..)
            .unwrap_or_default()
            .to_owned();
        let mut added: Vec<String> = parts
            .iter()
            .skip(1)
            .map(|part| (*part).to_owned())
            .collect();
        let Some(head) = self.lines.get_mut(start.line) else {
            return start;
        };
        head.truncate(start.col);
        head.push_str(first);
        let new_end = if let Some(last) = added.last_mut() {
            let col = last.len();
            last.push_str(&tail);
            Pos::new(start.line + added.len(), col)
        } else {
            let col = head.len();
            head.push_str(&tail);
            Pos::new(start.line, col)
        };
        let removed = (start.line + 1).min(self.lines.len())..(end.line + 1).min(self.lines.len());
        drop(self.lines.splice(removed, added));
        new_end
    }
}

/// Returns the two positions in text order.
pub(crate) fn ordered(a: Pos, b: Pos) -> (Pos, Pos) {
    if a <= b { (a, b) } else { (b, a) }
}

/// Splits `text` at LF, CRLF, and bare CR; always returns at least one part.
pub(crate) fn split_lines(text: &str) -> Vec<&str> {
    let bytes = text.as_bytes();
    let mut parts = Vec::with_capacity(1);
    let (mut start, mut at) = (0, 0);
    while let Some(&byte) = bytes.get(at) {
        if byte == b'\n' || byte == b'\r' {
            parts.push(text.get(start..at).unwrap_or_default());
            at += if byte == b'\r' && bytes.get(at + 1) == Some(&b'\n') {
                2
            } else {
                1
            };
            start = at;
        } else {
            at += 1;
        }
    }
    parts.push(text.get(start..).unwrap_or_default());
    parts
}

#[cfg(test)]
mod tests {
    use krill_protocol::text::apply;

    use super::*;

    /// Applies `change` to `daemon` as the daemon would and checks both copies agree.
    fn agree(buffer: &Buffer, daemon: &mut String, change: &Change) {
        apply(daemon, std::slice::from_ref(change)).unwrap();
        assert_eq!(&buffer.text(), daemon);
    }

    #[test]
    fn lines_split_at_every_break_and_keep_the_first_style() {
        let crlf = Buffer::new("a\r\nb\r\n");
        assert_eq!(crlf.line_count(), 3);
        assert_eq!(crlf.eol(), "\r\n");
        assert_eq!(crlf.text(), "a\r\nb\r\n");
        let mixed = Buffer::new("a\rb\nc");
        assert_eq!(mixed.line(1), "b");
        assert_eq!(mixed.eol(), "\r");
        assert_eq!(Buffer::new("").line_count(), 1);
        assert_eq!(Buffer::new("x").eol(), "\n");
        assert_eq!(split_lines("a\r\n\nb"), ["a", "", "b"]);
    }

    #[test]
    fn insert_within_a_line_uses_utf16_columns() {
        let source = "한글 😀 끝";
        let mut buffer = Buffer::new(source);
        let mut daemon = source.to_owned();
        // After the two syllables, the emoji, and two spaces is byte 12 and UTF-16 column 6.
        let (edit, change) = buffer.replace(Pos::new(0, 12), Pos::new(0, 12), "새");
        assert_eq!(change.range.unwrap().start.character, 6);
        assert_eq!(edit.new_end, Pos::new(0, 15));
        assert_eq!(buffer.line(0), "한글 😀 새끝");
        agree(&buffer, &mut daemon, &change);
    }

    #[test]
    fn replacing_across_lines_joins_and_splits_them() {
        let source = "first\nsecond 😀\nthird";
        let mut buffer = Buffer::new(source);
        let mut daemon = source.to_owned();
        let (edit, change) = buffer.replace(Pos::new(0, 2), Pos::new(2, 1), "X\nY");
        assert_eq!(buffer.text(), "fiX\nYhird");
        assert_eq!(edit.removed, "rst\nsecond 😀\nt");
        assert_eq!(edit.new_end, Pos::new(1, 1));
        agree(&buffer, &mut daemon, &change);
        // A deletion across lines leaves one line.
        let (edit, change) = buffer.replace(Pos::new(0, 3), Pos::new(1, 0), "");
        assert_eq!(buffer.text(), "fiXYhird");
        assert_eq!(edit.new_end, Pos::new(0, 3));
        agree(&buffer, &mut daemon, &change);
        // Inserting lines in the middle of one.
        let (edit, change) = buffer.replace(Pos::new(0, 2), Pos::new(0, 2), "1\n2\n3");
        assert_eq!(buffer.line_count(), 3);
        assert_eq!(edit.new_end, Pos::new(2, 1));
        agree(&buffer, &mut daemon, &change);
    }

    #[test]
    fn inserted_breaks_follow_the_document() {
        let source = "a\r\nb";
        let mut buffer = Buffer::new(source);
        let mut daemon = source.to_owned();
        let (_, change) = buffer.replace(Pos::new(1, 1), Pos::new(1, 1), "\nc\r\nd");
        assert_eq!(change.text, "\r\nc\r\nd");
        agree(&buffer, &mut daemon, &change);
        // Removing a CRLF break counts as one line break, not two characters.
        let (edit, change) = buffer.replace(Pos::new(0, 1), Pos::new(1, 0), "");
        assert_eq!(edit.removed, "\r\n");
        agree(&buffer, &mut daemon, &change);
    }

    #[test]
    fn positions_clamp_onto_char_boundaries() {
        let buffer = Buffer::new("가나\nx");
        assert_eq!(buffer.clamp(Pos::new(0, 4)), Pos::new(0, 3));
        assert_eq!(buffer.clamp(Pos::new(9, 9)), Pos::new(1, 1));
        assert_eq!(buffer.end(), Pos::new(1, 1));
        assert_eq!(buffer.slice(Pos::new(1, 1), Pos::new(0, 3), "\n"), "나\nx");
    }

    #[test]
    fn a_ten_thousand_line_file_edits_one_line() {
        let source = "fn f() -> u32 { 1 }\n".repeat(10_000);
        let mut buffer = Buffer::new(&source);
        let before = buffer.lines.as_ptr();
        let (_, change) = buffer.replace(Pos::new(5_000, 3), Pos::new(5_000, 3), "x");
        // Typing does not move or rebuild the line list.
        assert_eq!(buffer.lines.as_ptr(), before);
        assert_eq!(change.range.unwrap().start.line, 5_000);
        assert_eq!(buffer.line(5_000), "fn xf() -> u32 { 1 }");
    }
}
