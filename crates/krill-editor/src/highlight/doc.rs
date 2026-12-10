use krill_protocol::text::{LineIndex, apply_change};
use tree_sitter::InputEdit;

use crate::text::Change;

use super::lines::point_of;
use super::{MAX_HIGHLIGHT_BYTES, MAX_HIGHLIGHT_LINES};

const MAX_PENDING_EDITS: usize = 1_024;

pub(super) struct Text {
    pub(super) source: String,
    pub(super) lines: LineIndex,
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
        Self { source, lines }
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
        for change in changes {
            if change.range.is_none() {
                *text = Text::new(change.text.clone());
                self.edits = None;
            } else if !apply_edit(text, &mut self.edits, change) {
                self.desynced = true;
                return;
            }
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
            text: (!text.is_plain()).then(|| Text {
                source: text.source.clone(),
                lines: text.lines.clone(),
            }),
            edits: self.edits.replace(Vec::new()),
        })
    }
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
