//! Shared text positions, changes, and UTF-16 conversions.

use std::fmt;

use serde::{Deserialize, Serialize};

use crate::errors;

/// Zero-based location in a document, ordered by line and then column.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
pub struct Position {
    /// Document line.
    pub line: u32,
    /// Column measured in UTF-16 code units.
    pub character: u32,
}

/// Half-open range in a document.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Range {
    /// Inclusive start.
    pub start: Position,
    /// Exclusive end.
    pub end: Position,
}

/// Replacement for a range or the whole document.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Change {
    /// Range to replace, or none to replace the entire document.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub range: Option<Range>,
    /// Replacement text.
    pub text: String,
}

/// A text change could not be applied.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TextError {
    /// The range starts after it ends, before either position is clamped.
    InvalidRange,
    /// The line index was built for different text, so its offsets do not fit this text.
    IndexMismatch,
}

impl fmt::Display for TextError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidRange => formatter.write_str(errors::INVALID_RANGE),
            Self::IndexMismatch => formatter.write_str("line index does not match the text"),
        }
    }
}

impl std::error::Error for TextError {}

/// Start offsets for the lines of a document.
///
/// Pass the indexed text to lookups and use [`apply_change`] to update the pair.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LineIndex {
    starts: Vec<usize>,
}

impl LineIndex {
    /// Indexes LF, CRLF, and bare CR line breaks without changing the text.
    pub fn new(text: &str) -> Self {
        let starts = if text.as_bytes().contains(&b'\r') {
            document_line_starts(text).collect()
        } else {
            std::iter::once(0)
                .chain(text.match_indices('\n').map(|(index, _)| index + 1))
                .collect()
        };
        Self { starts }
    }

    /// Returns the number of lines, including any empty line at the end.
    pub fn line_count(&self) -> u32 {
        as_u32(self.starts.len())
    }

    /// Shifts existing line starts after same-line edits that preserve all line breaks.
    ///
    /// Pass the edits in ascending zero-based line order, including repeated
    /// lines, with byte boundaries in the original document's coordinates.
    pub fn shift_after_lines(&mut self, edits: impl IntoIterator<Item = (usize, ByteEdit)>) {
        let mut first = 0;
        let mut delta = 0_isize;
        for (line, edit) in edits {
            let next = line.saturating_add(1).min(self.starts.len());
            self.shift_line_starts(first..next, delta);
            let old_end = isize::try_from(edit.old_end).unwrap_or(isize::MAX);
            let new_end = isize::try_from(edit.new_end).unwrap_or(isize::MAX);
            delta = delta.saturating_add(new_end - old_end);
            first = next;
        }
        self.shift_line_starts(first..self.starts.len(), delta);
    }

    fn shift_line_starts(&mut self, range: std::ops::Range<usize>, delta: isize) {
        if delta != 0
            && let Some(starts) = self.starts.get_mut(range)
        {
            for start in starts {
                *start = start.saturating_add_signed(delta);
            }
        }
    }

    /// Returns the byte range of a line in the indexed text, excluding its line break.
    pub fn line_span(&self, text: &str, line: u32) -> Option<std::ops::Range<usize>> {
        let (start, contents) = self.line(text, line as usize)?;
        Some(start..start + contents.len())
    }

    /// Maps a UTF-16 position in the indexed text to a clamped byte offset.
    pub fn offset(&self, text: &str, pos: Position) -> usize {
        self.line(text, pos.line as usize)
            .map_or(text.len(), |(start, contents)| {
                start + utf16_to_byte(contents, pos.character)
            })
    }

    /// Maps a byte offset in the indexed text to a clamped UTF-16 position.
    pub fn position(&self, text: &str, offset: usize) -> Position {
        let offset = offset.min(text.len());
        let line = self
            .starts
            .partition_point(|&start| start <= offset)
            .saturating_sub(1);
        let (start, contents) = self.line(text, line).unwrap_or_default();
        Position {
            line: as_u32(line),
            character: byte_to_utf16(contents, offset.saturating_sub(start)),
        }
    }

    fn line<'a>(&self, text: &'a str, line: usize) -> Option<(usize, &'a str)> {
        let start = *self.starts.get(line)?;
        let end = self.starts.get(line + 1).copied().unwrap_or(text.len());
        Some((start, line_text(text, start, end)?))
    }

    fn update(&mut self, text: &str, edit: ByteEdit) {
        // A CR just outside the replaced bytes can start or stop pairing with an LF.
        let scan_start = edit.start.saturating_sub(1);
        let old_scan_end = edit.old_end.saturating_add(1);
        let scan_end = edit.new_end.saturating_add(1).min(text.len());
        let first = self.starts.partition_point(|&start| start <= scan_start);
        let after = self.starts.partition_point(|&start| start <= old_scan_end);
        if edit.old_end != edit.new_end {
            for start in self.starts.iter_mut().skip(after) {
                *start = *start - edit.old_end + edit.new_end;
            }
        }
        let replacement = line_break_ends(text.as_bytes(), scan_start..scan_end);
        drop(self.starts.splice(first..after, replacement));
    }
}

/// Byte boundaries of an applied change.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ByteEdit {
    /// Start of the replacement in both versions of the text.
    pub start: usize,
    /// Exclusive end of the replaced bytes before the edit.
    pub old_end: usize,
    /// Exclusive end of the inserted bytes after the edit.
    pub new_end: usize,
}

/// Applies a batch of changes in order, using each edit's result for the next.
///
/// # Errors
///
/// Returns [`TextError::InvalidRange`] for an inverted range and leaves the text unchanged.
pub fn apply(text: &mut String, changes: &[Change]) -> Result<(), TextError> {
    if changes.is_empty() {
        return Ok(());
    }
    for change in changes {
        validate_range(change)?;
    }

    let mut index = LineIndex::new(text);
    for change in changes {
        let _edit = apply_change(text, &mut index, change)?;
    }
    Ok(())
}

/// Applies a change and incrementally updates the index built for the current text.
///
/// # Errors
///
/// Returns [`TextError::InvalidRange`] for an inverted range and
/// [`TextError::IndexMismatch`] when the index was built for different text.
/// Either way the text and index stay unchanged.
pub fn apply_change(
    text: &mut String,
    index: &mut LineIndex,
    change: &Change,
) -> Result<ByteEdit, TextError> {
    validate_range(change)?;
    let (start, old_end) = change.range.map_or((0, text.len()), |range| {
        (
            index.offset(text, range.start),
            index.offset(text, range.end),
        )
    });
    if start > old_end || !text.is_char_boundary(start) || !text.is_char_boundary(old_end) {
        return Err(TextError::IndexMismatch);
    }
    text.replace_range(start..old_end, &change.text);
    let edit = ByteEdit {
        start,
        old_end,
        new_end: start + change.text.len(),
    };
    index.update(text, edit);
    Ok(edit)
}

fn validate_range(change: &Change) -> Result<(), TextError> {
    if change.range.is_some_and(|range| range.start > range.end) {
        return Err(TextError::InvalidRange);
    }
    Ok(())
}

/// Maps a UTF-16 position to a byte offset without building an index.
///
/// Positions beyond a line or the document stop at its end. A column inside a
/// surrogate pair maps to the start of its character.
pub fn offset_of(text: &str, pos: Position) -> usize {
    let mut starts = document_line_starts(text);
    let Some(start) = starts.nth(pos.line as usize) else {
        return text.len();
    };
    let end = starts.next().unwrap_or(text.len());
    start
        + utf16_to_byte(
            line_text(text, start, end).unwrap_or_default(),
            pos.character,
        )
}

/// Maps a byte offset to a UTF-16 position without building an index.
///
/// Offsets beyond the document stop at its end. An offset inside a character
/// maps to its start, and an offset inside CRLF maps to the preceding line's end.
pub fn position_of(text: &str, offset: usize) -> Position {
    let offset = offset.min(text.len());
    let mut starts = line_break_ends(text.as_bytes(), 0..text.len()).peekable();
    let mut start = 0;
    let mut line = 0_u32;
    while let Some(next) = starts.next_if(|&next| next <= offset) {
        start = next;
        line = line.saturating_add(1);
    }
    let end = starts.next().unwrap_or(text.len());
    Position {
        line,
        character: byte_to_utf16(
            line_text(text, start, end).unwrap_or_default(),
            offset - start,
        ),
    }
}

/// Counts UTF-16 code units, saturating at `u32::MAX`.
pub fn utf16_len(s: &str) -> u32 {
    as_u32(s.encode_utf16().count())
}

/// Converts a UTF-16 column to a byte offset, clamping to a character boundary.
pub fn utf16_to_byte(line: &str, character: u32) -> usize {
    let mut units = 0;
    for (offset, ch) in line.char_indices() {
        units += ch.len_utf16();
        if (character as usize) < units {
            return offset;
        }
    }
    line.len()
}

/// Converts a byte offset to a UTF-16 column, rounding down to a character boundary.
pub fn byte_to_utf16(line: &str, byte: usize) -> u32 {
    let end = line.floor_char_boundary(byte);
    utf16_len(line.get(..end).unwrap_or_default())
}

fn as_u32(value: usize) -> u32 {
    u32::try_from(value).unwrap_or(u32::MAX)
}

fn line_text(text: &str, start: usize, end: usize) -> Option<&str> {
    Some(text.get(start..end)?.trim_end_matches(['\r', '\n']))
}

fn document_line_starts(text: &str) -> impl Iterator<Item = usize> {
    std::iter::once(0).chain(line_break_ends(text.as_bytes(), 0..text.len()))
}

fn line_break_ends(bytes: &[u8], scan: std::ops::Range<usize>) -> impl Iterator<Item = usize> {
    let start = scan.start;
    bytes
        .get(scan)
        .unwrap_or_default()
        .iter()
        .enumerate()
        .filter_map(move |(index, &byte)| {
            let end = start + index + 1;
            match byte {
                b'\n' => Some(end),
                b'\r' if bytes.get(end) != Some(&b'\n') => Some(end),
                _ => None,
            }
        })
}

#[cfg(test)]
mod tests {
    use super::{
        ByteEdit, Change, LineIndex, Position, Range, TextError, apply, apply_change,
        byte_to_utf16, offset_of, position_of, utf16_len, utf16_to_byte,
    };

    #[test]
    fn stale_index_is_an_error_not_a_panic() {
        let mut index = LineIndex::new("ab\ncd\nef");
        let mut text = String::from("a한bcdefg");
        let result = apply_change(&mut text, &mut index, &change((0, 0), (2, 0), "x"));
        assert_eq!(result, Err(TextError::IndexMismatch));
        assert_eq!(text, "a한bcdefg");
    }

    #[test]
    fn utf16_columns_count_surrogate_pairs() {
        let line = "a😀b";
        assert_eq!(utf16_to_byte(line, 3), 5);
        assert_eq!(byte_to_utf16(line, 5), 3);
        assert_eq!(utf16_to_byte(line, 2), 1); // inside the pair snaps before it
        assert_eq!(utf16_to_byte(line, 99), 6);
        assert_eq!(utf16_to_byte("한글x", 2), 6);
        assert_eq!(byte_to_utf16(line, 4), 1);
        assert_eq!(utf16_len(line), 4);
    }

    #[test]
    fn applies_utf16_ranges_with_hangul_and_emoji() {
        let mut text = String::from("한글😀a\nb");
        apply(&mut text, &[change((0, 4), (0, 5), "Z")]).unwrap(); // after the emoji (2 + 2 units)
        assert_eq!(text, "한글😀Z\nb");
    }

    #[test]
    fn position_inside_surrogate_pair_snaps_before() {
        let mut text = String::from("😀");
        apply(&mut text, &[change((0, 1), (0, 1), "x")]).unwrap();
        assert_eq!(text, "x😀");
    }

    #[test]
    fn changes_apply_in_sequence() {
        let mut text = String::from("abc");
        apply(
            &mut text,
            &[change((0, 0), (0, 0), "X"), change((0, 2), (0, 2), "Y")],
        )
        .unwrap();
        assert_eq!(text, "XaYbc"); // the second change sees the first
        let mut text = String::from("abc");
        apply(
            &mut text,
            &[change((0, 2), (0, 2), "Y"), change((0, 0), (0, 0), "X")],
        )
        .unwrap();
        assert_eq!(text, "XabYc"); // descending multi-cursor order gives the same result either way
    }

    #[test]
    fn inverted_range_is_invalid_and_batch_leaves_text_unchanged() {
        let mut text = String::from("abcdef");
        let result = apply(
            &mut text,
            &[change((0, 0), (0, 0), "X"), change((0, 5), (0, 2), "Y")],
        );
        assert_eq!(result, Err(TextError::InvalidRange));
        assert_eq!(text, "abcdef");

        let mut index = LineIndex::new(&text);
        let result = apply_change(&mut text, &mut index, &change((9, 0), (8, 0), "Z"));
        assert_eq!(result, Err(TextError::InvalidRange));
        assert_eq!(TextError::InvalidRange.to_string(), "invalid_range");
        assert_eq!(text, "abcdef");
        assert_eq!(index, LineIndex::new(&text));
    }

    #[test]
    fn offset_clamps_past_line_and_document_end() {
        let text = "ab\r\ncd";
        assert_eq!(
            offset_of(
                text,
                Position {
                    line: 0,
                    character: 99
                }
            ),
            2
        );
        assert_eq!(
            offset_of(
                text,
                Position {
                    line: 99,
                    character: 0
                }
            ),
            text.len()
        );
        assert_eq!(
            position_of(text, 4),
            Position {
                line: 1,
                character: 0
            }
        );
    }

    #[test]
    fn crlf_and_cr_are_line_breaks() {
        let text = "a\r\nb\rc\nd";
        let index = LineIndex::new(text);
        assert_eq!(index.line_count(), 4);
        assert_eq!(index.line_span(text, 0), Some(0..1));
        assert_eq!(
            index.position(text, 2),
            Position {
                line: 0,
                character: 1
            }
        );
    }

    #[test]
    fn crlf_lines_are_preserved_byte_for_byte() {
        let mut text = String::from("a\r\nb\r\n");
        apply(&mut text, &[change((1, 0), (1, 1), "c")]).unwrap();
        assert_eq!(text, "a\r\nc\r\n");
    }

    #[test]
    fn null_range_replaces_everything() {
        let mut text = String::from("old");
        apply(
            &mut text,
            &[Change {
                range: None,
                text: "x".into(),
            }],
        )
        .unwrap();
        assert_eq!(text, "x");
    }

    #[test]
    fn apply_change_replaces_range_and_reports_bytes() {
        let mut text = String::from("fn main() {}");
        let mut index = LineIndex::new(&text);
        let edit = apply_change(&mut text, &mut index, &change((0, 3), (0, 7), "실행")).unwrap();
        assert_eq!(text, "fn 실행() {}");
        assert_eq!(
            edit,
            ByteEdit {
                start: 3,
                old_end: 7,
                new_end: 9
            }
        );
    }

    #[test]
    fn inserting_lf_after_cr_merges_line_break() {
        let mut text = String::from("a\rb");
        let mut index = LineIndex::new(&text);
        let edit = apply_change(&mut text, &mut index, &change((1, 0), (1, 0), "\n")).unwrap();
        assert_eq!(
            edit,
            ByteEdit {
                start: 2,
                old_end: 2,
                new_end: 3
            }
        );
        assert_eq!(text, "a\r\nb");
        assert_eq!(index.line_count(), 2);
        assert_eq!(index.line_span(&text, 1), Some(3..4));

        let edit = apply_change(&mut text, &mut index, &change((0, 1), (1, 0), "")).unwrap();
        assert_eq!(
            edit,
            ByteEdit {
                start: 1,
                old_end: 3,
                new_end: 1
            }
        );
        assert_eq!(text, "ab");
        assert_eq!(index.line_count(), 1);
    }

    #[test]
    fn incremental_index_matches_rebuild() {
        let mut seed = 0x7c95_218b_u32;
        let mut text = String::from("한글😀\r\nsecond\rthird\n");
        let mut index = LineIndex::new(&text);
        let inserts = ["", "한글", "😀", "\r\n", "\r", "\n", "a\r\nb", "\n😀\r"];

        for _ in 0..500 {
            let line_count = index.line_count();
            let start = (
                next_random(&mut seed) % (line_count + 1),
                next_random(&mut seed) % 9,
            );
            let end_line = (start.0 + next_random(&mut seed) % 3).min(line_count);
            let end = (end_line, next_random(&mut seed) % 9);
            let (start, end) = (start.min(end), start.max(end));
            let insert = inserts[(next_random(&mut seed) as usize) % inserts.len()];
            let edit = apply_change(&mut text, &mut index, &change(start, end, insert)).unwrap();
            assert_eq!(text.get(edit.start..edit.new_end), Some(insert));
            assert_eq!(index, LineIndex::new(&text), "{text:?}");

            for offset in 0..=text.len() + 1 {
                let pos = index.position(&text, offset);
                assert_eq!(pos, position_of(&text, offset), "{text:?} at {offset}");
                assert_eq!(
                    index.offset(&text, pos),
                    offset_of(&text, pos),
                    "{text:?} at {pos:?}"
                );
            }
        }
    }

    fn change(start: (u32, u32), end: (u32, u32), text: &str) -> Change {
        Change {
            range: Some(Range {
                start: Position {
                    line: start.0,
                    character: start.1,
                },
                end: Position {
                    line: end.0,
                    character: end.1,
                },
            }),
            text: text.into(),
        }
    }

    fn next_random(seed: &mut u32) -> u32 {
        *seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        *seed >> 8
    }
}
