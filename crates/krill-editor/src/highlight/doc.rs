use krill_protocol::text::{ByteEdit, LineIndex, apply_change};
use tree_sitter::{InputEdit, Point};

use crate::text::Change;

use super::lines::point_of;
use super::{MAX_HIGHLIGHT_BYTES, MAX_HIGHLIGHT_LINES};

const MAX_PENDING_EDITS: usize = 1_024;

#[derive(Clone)]
pub(super) struct Text {
    pub(super) source: String,
    pub(super) lines: LineIndex,
    has_bare_cr: bool,
}

pub(super) struct Update {
    pub(super) version: i64,
    pub(super) line_count: u32,
    pub(super) text: Option<Text>,
    pub(super) edits: Option<Vec<InputEdit>>,
}

pub(super) struct Document {
    text: Option<Text>,
    version: i64,
    edits: Option<Vec<InputEdit>>,
    desynced: bool,
}

impl Text {
    fn new(source: String) -> Self {
        let lines = LineIndex::new(&source);
        let has_bare_cr = contains_bare_cr(&source);
        Self {
            source,
            lines,
            has_bare_cr,
        }
    }

    fn is_plain(&self) -> bool {
        self.source.len() > MAX_HIGHLIGHT_BYTES || self.lines.line_count() > MAX_HIGHLIGHT_LINES
    }
}

impl Document {
    pub(super) fn new(source: String) -> Self {
        Self {
            text: Some(Text::new(source)),
            version: 0,
            edits: None,
            desynced: false,
        }
    }

    pub(super) fn is_plain(&self) -> bool {
        self.text.as_ref().is_none_or(Text::is_plain)
    }

    pub(super) fn is_disposed(&self) -> bool {
        self.text.is_none()
    }

    pub(super) fn dispose(&mut self) {
        self.text = None;
        self.edits = None;
    }

    pub(super) fn edit(&mut self, changes: &[Change], version: i64) {
        let Some(text) = &mut self.text else { return };
        if version <= self.version {
            self.desynced = true;
            return;
        }
        let reset = changes.iter().rposition(|change| change.range.is_none());
        let Some(changes) = changes.get(reset.unwrap_or_default()..) else {
            return;
        };
        if self.desynced && reset.is_none() {
            return;
        }
        if changes
            .iter()
            .any(|change| change.range.is_some_and(|range| range.start > range.end))
        {
            self.desynced = true;
            return;
        }
        if !apply_changes(text, &mut self.edits, changes) {
            self.desynced = true;
            return;
        }
        self.version = version;
        self.desynced = false;
        if text.is_plain() {
            self.edits = None;
        }
    }

    pub(super) fn take_update(&mut self, rendered: Option<i64>) -> Option<Update> {
        let text = self.text.as_ref()?;
        if rendered == Some(self.version) {
            return None;
        }
        Some(Update {
            version: self.version,
            line_count: text.lines.line_count(),
            text: (!text.is_plain()).then(|| text.clone()),
            edits: self.edits.replace(Vec::new()),
        })
    }
}

fn apply_changes(text: &mut Text, edits: &mut Option<Vec<InputEdit>>, changes: &[Change]) -> bool {
    if changes.len() >= 16
        && let Some(batch) = apply_descending_line_edits(text, changes)
    {
        if let Some(queue) = edits {
            if queue.len() + batch.len() > MAX_PENDING_EDITS {
                *edits = None;
            } else {
                queue.extend(batch);
            }
        }
        return true;
    }
    for change in changes {
        if change.range.is_none() {
            *text = Text::new(change.text.clone());
            *edits = None;
        } else if !apply_edit(text, edits, change) {
            return false;
        }
    }
    if text.has_bare_cr || changes.iter().any(|change| change.text.contains('\r')) {
        text.has_bare_cr = contains_bare_cr(&text.source);
    }
    true
}

fn contains_bare_cr(source: &str) -> bool {
    source
        .match_indices('\r')
        .any(|(index, _)| source.as_bytes().get(index + 1) != Some(&b'\n'))
}

fn apply_descending_line_edits(text: &mut Text, changes: &[Change]) -> Option<Vec<InputEdit>> {
    // A bare CR could pair with an existing LF after deleting text between them.
    if text.has_bare_cr {
        return None;
    }
    let edits: Vec<_> = changes
        .iter()
        .map(|change| same_line_edit(text, change))
        .collect::<Option<_>>()?;
    let growth: usize = edits
        .iter()
        .map(|edit| edit.new_end_byte.saturating_sub(edit.old_end_byte))
        .sum();
    let mut source = String::with_capacity(text.source.len() + growth);
    let mut copied = 0;
    for (edit, change) in edits.iter().zip(changes).rev() {
        source.push_str(text.source.get(copied..edit.start_byte)?);
        source.push_str(&change.text);
        copied = edit.old_end_byte;
    }
    source.push_str(text.source.get(copied..)?);
    if edits
        .iter()
        .any(|edit| edit.new_end_byte != edit.old_end_byte)
    {
        text.lines.shift_after_lines(edits.iter().rev().map(|edit| {
            (
                edit.start_position.row,
                ByteEdit {
                    start: edit.start_byte,
                    old_end: edit.old_end_byte,
                    new_end: edit.new_end_byte,
                },
            )
        }));
    }
    text.source = source;
    Some(edits)
}

fn same_line_edit(text: &Text, change: &Change) -> Option<InputEdit> {
    let range = change.range?;
    if range.start > range.end
        || range.start.line != range.end.line
        || change.text.contains(['\r', '\n'])
    {
        return None;
    }
    let row = range.start.line as usize;
    let bytes = text.lines.line_span(&text.source, range.start.line)?;
    let line = text.source.get(bytes.clone())?;
    let start_column = exact_byte_column(line, range.start.character)?;
    let end_column = if range.start == range.end {
        start_column
    } else {
        exact_byte_column(line, range.end.character)?
    };
    let start_byte = bytes.start + start_column;
    let old_end_byte = bytes.start + end_column;
    let new_end_byte = start_byte + change.text.len();
    Some(InputEdit {
        start_byte,
        old_end_byte,
        new_end_byte,
        start_position: Point::new(row, start_column),
        old_end_position: Point::new(row, end_column),
        new_end_position: Point::new(row, start_column + change.text.len()),
    })
}

fn exact_byte_column(line: &str, column: u32) -> Option<usize> {
    // Clamped columns can refer to new text after an earlier edit in the batch.
    let target = column as usize;
    if line.is_ascii() {
        return (target <= line.len()).then_some(target);
    }
    let mut column = 0;
    for (byte, character) in line.char_indices() {
        if column == target {
            return Some(byte);
        }
        column += character.len_utf16();
        if column > target {
            return None;
        }
    }
    (column == target).then_some(line.len())
}

fn apply_edit(text: &mut Text, edits: &mut Option<Vec<InputEdit>>, change: &Change) -> bool {
    let Some(edit_queue) = edits else {
        return apply_change(&mut text.source, &mut text.lines, change).is_ok();
    };
    let Some(range) = change.range else {
        return false;
    };
    let start = text.lines.offset(&text.source, range.start);
    let old_end = text.lines.offset(&text.source, range.end);
    // The preceding CR can change its normalized form when an adjacent LF is inserted or removed.
    let edit_start = start
        .checked_sub(1)
        .filter(|&before| text.source.as_bytes().get(before) == Some(&b'\r'))
        .unwrap_or(start);
    let start_position = point_of(&text.lines, &text.source, edit_start);
    let old_end_position = point_of(&text.lines, &text.source, old_end);
    let Ok(edit) = apply_change(&mut text.source, &mut text.lines, change) else {
        return false;
    };
    edit_queue.push(InputEdit {
        start_byte: edit_start,
        old_end_byte: edit.old_end,
        new_end_byte: edit.new_end,
        start_position,
        old_end_position,
        new_end_position: point_of(&text.lines, &text.source, edit.new_end),
    });
    if edit_queue.len() > MAX_PENDING_EDITS {
        *edits = None;
    }
    true
}

#[cfg(test)]
mod tests {
    use krill_protocol::text::{Position, Range};

    use super::{Change, Text, apply_changes, apply_descending_line_edits, apply_edit};

    fn replace(line: u32, start: u32, end: u32, text: &str) -> Change {
        Change {
            range: Some(Range {
                start: Position {
                    line,
                    character: start,
                },
                end: Position {
                    line,
                    character: end,
                },
            }),
            text: text.into(),
        }
    }

    #[test]
    fn descending_line_batch_matches_sequential_tree_edits() {
        let source = "한😀yz\n".repeat(41);
        let changes: Vec<_> = (0..40)
            .rev()
            .flat_map(|line| [replace(line, 4, 5, "!"), replace(line, 1, 3, "💡새")])
            .collect();
        let mut sequential = Text::new(source.clone());
        let mut expected = Some(Vec::new());
        for change in &changes {
            assert!(apply_edit(&mut sequential, &mut expected, change));
        }
        let mut batch = Text::new(source);
        let actual = apply_descending_line_edits(&mut batch, &changes);
        assert_eq!(batch.source, sequential.source);
        assert_eq!(batch.lines, sequential.lines);
        assert_eq!(actual, expected);
    }

    #[test]
    fn descending_crlf_batch_shifts_existing_line_starts() {
        let source = "a한😀z\r\n".repeat(100);
        let mut batch = Text::new(source.clone());
        let mut sequential = Text::new(source);
        let changes: Vec<_> = (10..90)
            .rev()
            .flat_map(|line| [replace(line, 4, 5, "xx"), replace(line, 1, 4, "")])
            .collect();
        let mut expected = Some(Vec::new());
        for change in &changes {
            assert!(apply_edit(&mut sequential, &mut expected, change));
        }
        let actual = apply_descending_line_edits(&mut batch, &changes);
        assert_eq!(actual, expected);
        assert_eq!(batch.source, sequential.source);
        assert_eq!(batch.lines, sequential.lines);
    }

    #[test]
    fn descending_line_batch_preserves_fallback_inputs() {
        let mut text = Text::new("ab\ncd".into());
        assert!(apply_descending_line_edits(
            &mut text, &[replace(0, 0, 1, "x"), replace(1, 0, 1, "y")],
        ).is_none());
        assert!(
            apply_descending_line_edits(
                &mut text,
                &[replace(1, 0, 1, "x\n"), replace(0, 0, 1, "y")],
            )
            .is_none()
        );
        assert_eq!(text.source, "ab\ncd");
        let mut mixed = Text::new("a\rb\nc".into());
        assert!(apply_descending_line_edits(
            &mut mixed, &[replace(1, 0, 1, ""), replace(0, 0, 1, "y")],
        ).is_none());
        assert_eq!(mixed.source, "a\rb\nc");
        let mut surrogate = Text::new("a😀b".into());
        assert!(apply_descending_line_edits(&mut surrogate, &[replace(0, 2, 2, "x")]).is_none());
        assert_eq!(surrogate.source, "a😀b");
    }

    #[test]
    fn descending_line_batch_clamps_against_each_current_line() {
        let source = "a😀\n".repeat(16);
        let changes: Vec<_> = (0..16)
            .rev()
            .flat_map(|line| [replace(line, 6, 6, "bc"), replace(line, 4, 4, "z")])
            .collect();
        let mut sequential = Text::new(source.clone());
        let mut expected = Some(Vec::new());
        for change in &changes {
            assert!(apply_edit(&mut sequential, &mut expected, change));
        }
        let mut actual = Text::new(source);
        let mut edits = Some(Vec::new());
        assert!(apply_changes(&mut actual, &mut edits, &changes));
        assert_eq!(actual.source, sequential.source);
        assert_eq!(actual.lines, sequential.lines);
        assert_eq!(edits, expected);
    }
}
