//! Editing commands on the text: caret moves, typing, deleting, clipboard text, undo.
//!
//! Every command that changes the text returns the protocol changes to send to
//! the daemon and to feed the highlighter, in order.

use std::time::Instant;

use krill_protocol::text::{Change, Position, Range, utf16_to_byte};

use super::buffer::{Buffer, Edit, Pos, ordered, split_lines};
use super::history::{EditKind, History};
use super::motion::{
    display_col, indent_len, line_end, line_start, next_char, next_word, prev_char, prev_word,
    vertical, word_at,
};
use super::selection::Selection;

/// Spaces Tab inserts.
pub(crate) const TAB: &str = "    ";

/// Where a caret move goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Motion {
    Left,
    Right,
    WordLeft,
    WordRight,
    /// First non-blank column, then column 0.
    LineStart,
    LineEnd,
    Up,
    Down,
    /// Up by this many lines.
    PageUp(usize),
    /// Down by this many lines.
    PageDown(usize),
    DocStart,
    DocEnd,
}

/// How much Backspace or Delete removes when nothing is selected.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Unit {
    Char,
    Word,
    /// To the line start (Backspace) or end (Delete).
    Line,
}

/// Text, selection, and undo history of one document.
#[derive(Debug)]
pub(crate) struct Editing {
    buffer: Buffer,
    sel: Selection,
    history: History,
}

impl Editing {
    /// Starts editing `text` with the caret at its start.
    pub(crate) fn new(text: &str) -> Self {
        Self {
            buffer: Buffer::new(text),
            sel: Selection::default(),
            history: History::default(),
        }
    }

    /// The text.
    pub(crate) fn buffer(&self) -> &Buffer {
        &self.buffer
    }

    /// The caret and selection.
    pub(crate) fn selection(&self) -> Selection {
        self.sel
    }

    /// Replaces the text with the daemon's, keeping the caret near where it was.
    ///
    /// Undo history is dropped: its edits no longer fit the new text.
    pub(crate) fn reset(&mut self, text: &str) {
        self.buffer = Buffer::new(text);
        self.sel = Selection {
            anchor: self.buffer.clamp(self.sel.anchor),
            head: self.buffer.clamp(self.sel.head),
            goal: None,
        };
        self.history.clear();
    }

    /// Applies another connection's changes, moving the caret and selection with the text.
    ///
    /// Undo history is dropped: its edits no longer fit the new text.
    pub(crate) fn apply_remote(&mut self, changes: &[Change]) {
        for change in changes {
            let Some(range) = change.range else {
                self.buffer = Buffer::new(&change.text);
                continue;
            };
            let (start, end) = (self.pos_of(range.start), self.pos_of(range.end));
            let (edit, _change) = self.buffer.replace(start, end, &change.text);
            self.sel.anchor = follow(self.sel.anchor, &edit);
            self.sel.head = follow(self.sel.head, &edit);
        }
        self.restore(self.sel);
        self.history.clear();
    }

    /// The text position of a protocol position, whose column counts UTF-16 units.
    fn pos_of(&self, position: Position) -> Pos {
        let line = usize::try_from(position.line).unwrap_or(usize::MAX);
        let col = utf16_to_byte(self.buffer.line(line), position.character);
        self.buffer.clamp(Pos::new(line, col))
    }

    /// Moves the caret, extending the selection when `extend` is set.
    pub(crate) fn move_caret(&mut self, motion: Motion, extend: bool) {
        let head = self.sel.head;
        let (start, end) = self.sel.range();
        let collapse = !extend && !self.sel.is_empty();
        let buffer = &self.buffer;
        let goal = || {
            self.sel
                .goal
                .unwrap_or_else(|| display_col(buffer.line(head.line), head.col))
        };
        let lines = |count: usize| isize::try_from(count).unwrap_or(isize::MAX);
        let (target, goal) = match motion {
            Motion::Left if collapse => (start, None),
            Motion::Right if collapse => (end, None),
            Motion::Left => (prev_char(buffer, head), None),
            Motion::Right => (next_char(buffer, head), None),
            Motion::WordLeft => (prev_word(buffer, head), None),
            Motion::WordRight => (next_word(buffer, head), None),
            Motion::LineStart => (line_start(buffer, head), None),
            Motion::LineEnd => (line_end(buffer, head), None),
            Motion::Up => (vertical(buffer, head, goal(), -1), Some(goal())),
            Motion::Down => (vertical(buffer, head, goal(), 1), Some(goal())),
            Motion::PageUp(count) => (vertical(buffer, head, goal(), -lines(count)), Some(goal())),
            Motion::PageDown(count) => (vertical(buffer, head, goal(), lines(count)), Some(goal())),
            Motion::DocStart => (Pos::default(), None),
            Motion::DocEnd => (buffer.end(), None),
        };
        let anchor = if extend { self.sel.anchor } else { target };
        self.sel = Selection {
            anchor,
            head: target,
            goal,
        };
        self.history.seal();
    }

    /// Puts the caret at `pos`, or extends the selection to it.
    pub(crate) fn place(&mut self, pos: Pos, extend: bool) {
        let head = self.buffer.clamp(pos);
        let anchor = if extend { self.sel.anchor } else { head };
        self.select(anchor, head);
    }

    /// Selects from `anchor` to `head`.
    pub(crate) fn select(&mut self, anchor: Pos, head: Pos) {
        self.sel = Selection {
            anchor: self.buffer.clamp(anchor),
            head: self.buffer.clamp(head),
            goal: None,
        };
        self.history.seal();
    }

    /// The word or run of punctuation or spaces around `pos`.
    pub(crate) fn word_at(&self, pos: Pos) -> (Pos, Pos) {
        word_at(&self.buffer, self.buffer.clamp(pos))
    }

    /// Selects `line` with its line break; the last line has none.
    pub(crate) fn select_line(&mut self, line: usize) {
        let start = self.buffer.clamp(Pos::new(line, 0));
        let end = if start.line + 1 < self.buffer.line_count() {
            Pos::new(start.line + 1, 0)
        } else {
            line_end(&self.buffer, start)
        };
        self.select(start, end);
    }

    /// Selects the whole text.
    pub(crate) fn select_all(&mut self) {
        self.select(Pos::default(), self.buffer.end());
    }

    /// The selected text with LF line breaks, or `None` when nothing is selected.
    pub(crate) fn selected_text(&self) -> Option<String> {
        let (start, end) = self.sel.range();
        (start != end).then(|| self.buffer.slice(start, end, "\n"))
    }

    /// Types or pastes `text` in place of the selection.
    pub(crate) fn insert(&mut self, text: &str, kind: EditKind, now: Instant) -> Vec<Change> {
        let (start, end) = self.sel.range();
        self.replace(start, end, text, kind, now)
    }

    /// Breaks the line at the caret, keeping the current line's indentation.
    pub(crate) fn newline(&mut self, now: Instant) -> Vec<Change> {
        let (start, _) = self.sel.range();
        let line = self.buffer.line(start.line);
        let indent = line
            .get(..indent_len(line).min(start.col))
            .unwrap_or_default();
        let text = format!("\n{indent}");
        self.insert(&text, EditKind::Other, now)
    }

    /// Deletes the selection, else `unit` before the caret.
    pub(crate) fn backspace(&mut self, unit: Unit, now: Instant) -> Vec<Change> {
        let (start, end) = self.sel.range();
        if start != end {
            return self.replace(start, end, "", EditKind::Deleting, now);
        }
        let from = match unit {
            Unit::Char => prev_char(&self.buffer, end),
            Unit::Word => prev_word(&self.buffer, end),
            Unit::Line if end.col == 0 => prev_char(&self.buffer, end),
            Unit::Line => Pos::new(end.line, 0),
        };
        self.replace(from, end, "", EditKind::Deleting, now)
    }

    /// Deletes the selection, else `unit` after the caret.
    pub(crate) fn delete(&mut self, unit: Unit, now: Instant) -> Vec<Change> {
        let (start, end) = self.sel.range();
        if start != end {
            return self.replace(start, end, "", EditKind::Deleting, now);
        }
        let to = match unit {
            Unit::Char => next_char(&self.buffer, start),
            Unit::Word => next_word(&self.buffer, start),
            Unit::Line if start.col == self.buffer.line(start.line).len() => {
                next_char(&self.buffer, start)
            }
            Unit::Line => line_end(&self.buffer, start),
        };
        self.replace(start, to, "", EditKind::Deleting, now)
    }

    /// Replaces `start..end` with `text` and records the step; empty when nothing changes.
    fn replace(
        &mut self,
        start: Pos,
        end: Pos,
        text: &str,
        kind: EditKind,
        now: Instant,
    ) -> Vec<Change> {
        if start == end && text.is_empty() {
            return Vec::new();
        }
        let before = self.sel;
        let (edit, change) = self.buffer.replace(start, end, text);
        self.sel = Selection::caret(edit.new_end);
        self.history.record(edit, kind, (before, self.sel), now);
        vec![change]
    }

    /// Applies edits a language server made against the current text, as one undo step.
    ///
    /// The first edit is the main one: the caret ends after its text, or at byte
    /// `caret` of that text. Edits that overlap one listed before them, and edits
    /// that change nothing, are left out. Returns the changes in the order made.
    pub(crate) fn apply_edits(
        &mut self,
        edits: &[(Range, String)],
        caret: Option<usize>,
    ) -> Vec<Change> {
        let mut spans: Vec<(Pos, Pos, &str, bool)> = Vec::with_capacity(edits.len());
        for (index, (range, text)) in edits.iter().enumerate() {
            let (start, end) = ordered(self.pos_of(range.start), self.pos_of(range.end));
            let overlaps = spans.iter().any(|&(s, e, _, _)| start < e && s < end);
            if !overlaps && (start != end || !text.is_empty()) {
                spans.push((start, end, text, index == 0));
            }
        }
        // Later places first, so the places of earlier edits still hold.
        spans.sort_by_key(|span| std::cmp::Reverse(span.0));
        let before = self.sel;
        let mut applied = Vec::with_capacity(spans.len());
        let mut changes = Vec::with_capacity(spans.len());
        let mut landing: Option<Pos> = None;
        for (start, end, text, main) in spans {
            let (edit, change) = self.buffer.replace(start, end, text);
            landing = landing.map(|pos| follow(pos, &edit));
            if main {
                landing = Some(caret_in(&edit, text, caret));
            }
            applied.push(edit);
            changes.push(change);
        }
        if applied.is_empty() {
            return changes;
        }
        if let Some(pos) = landing {
            self.sel = Selection::caret(self.buffer.clamp(pos));
        }
        self.history.push(applied, (before, self.sel));
        changes
    }

    /// Undoes the newest step; empty when there is none.
    pub(crate) fn undo(&mut self) -> Vec<Change> {
        let Some(step) = self.history.undo() else {
            return Vec::new();
        };
        let changes = step
            .edits
            .iter()
            .rev()
            .map(|edit| {
                self.buffer
                    .replace(edit.start, edit.new_end, &edit.removed)
                    .1
            })
            .collect();
        self.restore(step.before);
        self.history.undone(step);
        changes
    }

    /// Redoes the newest undone step; empty when there is none.
    pub(crate) fn redo(&mut self) -> Vec<Change> {
        let Some(step) = self.history.redo() else {
            return Vec::new();
        };
        let changes = step
            .edits
            .iter()
            .map(|edit| {
                self.buffer
                    .replace(edit.start, edit.old_end, &edit.inserted)
                    .1
            })
            .collect();
        self.restore(step.after);
        self.history.redone(step);
        changes
    }

    fn restore(&mut self, sel: Selection) {
        self.sel = Selection {
            anchor: self.buffer.clamp(sel.anchor),
            head: self.buffer.clamp(sel.head),
            goal: None,
        };
    }
}

/// Where the caret lands in the text `edit` put in: at byte `caret` of `text`, else after it.
fn caret_in(edit: &Edit, text: &str, caret: Option<usize>) -> Pos {
    let Some(prefix) = caret.and_then(|at| text.get(..at)) else {
        return edit.new_end;
    };
    let parts = split_lines(prefix);
    let last = parts.last().map_or(0, |part| part.len());
    match parts.len() {
        0 | 1 => Pos::new(edit.start.line, edit.start.col + last),
        lines => Pos::new(edit.start.line + lines - 1, last),
    }
}

/// Where `pos` ends up after `edit`: before it stays, after it shifts, inside it goes to its end.
fn follow(pos: Pos, edit: &Edit) -> Pos {
    if pos <= edit.start {
        return pos;
    }
    if pos < edit.old_end {
        return edit.new_end;
    }
    if pos.line == edit.old_end.line {
        Pos::new(
            edit.new_end.line,
            edit.new_end.col + (pos.col - edit.old_end.col),
        )
    } else {
        Pos::new(pos.line - edit.old_end.line + edit.new_end.line, pos.col)
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use krill_protocol::text::apply;

    use super::*;

    /// An editor and the daemon's copy of its text, kept in step by the changes.
    struct Pair {
        editing: Editing,
        daemon: String,
        now: Instant,
    }

    impl Pair {
        fn new(text: &str) -> Self {
            Self {
                editing: Editing::new(text),
                daemon: text.to_owned(),
                now: Instant::now(),
            }
        }

        fn send(&mut self, changes: &[Change]) {
            apply(&mut self.daemon, changes).unwrap();
            assert_eq!(self.editing.buffer().text(), self.daemon);
        }

        fn type_text(&mut self, text: &str) {
            for ch in text.chars() {
                self.now += Duration::from_millis(100);
                let changes =
                    self.editing
                        .insert(ch.encode_utf8(&mut [0; 4]), EditKind::Typing, self.now);
                self.send(&changes);
            }
        }

        fn undo(&mut self) {
            let changes = self.editing.undo();
            self.send(&changes);
        }

        fn redo(&mut self) {
            let changes = self.editing.redo();
            self.send(&changes);
        }

        fn text(&self) -> String {
            self.editing.buffer().text()
        }
    }

    #[test]
    fn typing_korean_and_emoji_sends_utf16_positions() {
        let mut pair = Pair::new("😀\n");
        pair.editing.move_caret(Motion::LineEnd, false);
        pair.type_text("한글");
        let changes = pair.editing.insert("!", EditKind::Typing, pair.now);
        let range = changes[0].range.unwrap();
        // The emoji is two UTF-16 units and each syllable one.
        assert_eq!((range.start.line, range.start.character), (0, 4));
        pair.send(&changes);
        assert_eq!(pair.text(), "😀한글!\n");
    }

    #[test]
    fn typing_replaces_the_selection() {
        let mut pair = Pair::new("one\ntwo\nthree");
        pair.editing.select(Pos::new(0, 1), Pos::new(2, 2));
        pair.type_text("X");
        assert_eq!(pair.text(), "oXree");
        assert_eq!(pair.editing.selection(), Selection::caret(Pos::new(0, 2)));
        pair.editing.select_all();
        assert_eq!(pair.editing.selected_text().as_deref(), Some("oXree"));
        let changes = pair.editing.insert("a\nb", EditKind::Other, pair.now);
        pair.send(&changes);
        assert_eq!(pair.text(), "a\nb");
    }

    #[test]
    fn consecutive_typing_undoes_as_one_step() {
        let mut pair = Pair::new("");
        pair.type_text("abc");
        pair.undo();
        assert_eq!(pair.text(), "");
        pair.redo();
        assert_eq!(pair.text(), "abc");
        assert_eq!(pair.editing.selection().head, Pos::new(0, 3));
    }

    #[test]
    fn caret_moves_and_pauses_break_undo_groups() {
        let mut pair = Pair::new("");
        pair.type_text("ab");
        pair.editing.move_caret(Motion::Left, false);
        pair.type_text("X");
        assert_eq!(pair.text(), "aXb");
        pair.now += Duration::from_secs(2);
        pair.type_text("Y");
        pair.undo();
        assert_eq!(pair.text(), "aXb");
        pair.undo();
        assert_eq!(pair.text(), "ab");
        pair.undo();
        assert_eq!(pair.text(), "");
        // Nothing left to undo sends nothing.
        assert_eq!(pair.editing.undo(), Vec::<Change>::new());
        pair.redo();
        pair.redo();
        assert_eq!(pair.text(), "aXb");
    }

    #[test]
    fn a_new_edit_drops_the_redo_steps() {
        let mut pair = Pair::new("");
        pair.type_text("a");
        pair.undo();
        pair.type_text("b");
        assert_eq!(pair.editing.redo(), Vec::<Change>::new());
        assert_eq!(pair.text(), "b");
    }

    #[test]
    fn return_keeps_the_line_indentation() {
        let mut pair = Pair::new("\tif x {\n");
        pair.editing.move_caret(Motion::LineEnd, false);
        let changes = pair.editing.newline(pair.now);
        pair.send(&changes);
        assert_eq!(pair.text(), "\tif x {\n\t\n");
        assert_eq!(pair.editing.selection().head, Pos::new(1, 1));
        // Inside the indentation only the part before the caret is repeated.
        let mut pair = Pair::new("        x");
        pair.editing.place(Pos::new(0, 2), false);
        let changes = pair.editing.newline(pair.now);
        pair.send(&changes);
        assert_eq!(pair.text(), "  \n        x");
        // A CRLF document gets CRLF.
        let mut pair = Pair::new("  a\r\n");
        pair.editing.place(Pos::new(0, 3), false);
        let changes = pair.editing.newline(pair.now);
        pair.send(&changes);
        assert_eq!(pair.text(), "  a\r\n  \r\n");
    }

    #[test]
    fn backspace_and_delete_remove_characters_words_and_lines() {
        let mut pair = Pair::new("let 이름 = 1;\nx");
        pair.editing.place(Pos::new(0, 10), false);
        let changes = pair.editing.backspace(Unit::Word, pair.now);
        pair.send(&changes);
        assert_eq!(pair.text(), "let  = 1;\nx");
        let changes = pair.editing.backspace(Unit::Char, pair.now);
        pair.send(&changes);
        assert_eq!(pair.text(), "let = 1;\nx");
        pair.editing.move_caret(Motion::LineEnd, false);
        let changes = pair.editing.delete(Unit::Char, pair.now);
        pair.send(&changes);
        assert_eq!(pair.text(), "let = 1;x");
        let changes = pair.editing.backspace(Unit::Line, pair.now);
        pair.send(&changes);
        assert_eq!(pair.text(), "x");
        pair.undo();
        assert_eq!(pair.text(), "let = 1;\nx");
        // At the very start nothing is deleted and nothing is sent.
        pair.editing.move_caret(Motion::DocStart, false);
        assert_eq!(
            pair.editing.backspace(Unit::Char, pair.now),
            Vec::<Change>::new()
        );
    }

    #[test]
    fn arrows_collapse_a_selection_and_shift_extends_it() {
        let mut pair = Pair::new("abc\ndef");
        pair.editing.select(Pos::new(1, 2), Pos::new(0, 1));
        pair.editing.move_caret(Motion::Right, false);
        assert_eq!(pair.editing.selection(), Selection::caret(Pos::new(1, 2)));
        pair.editing.move_caret(Motion::WordLeft, true);
        assert_eq!(pair.editing.selected_text().as_deref(), Some("de"));
        // The anchor stays where the selection started.
        pair.editing.move_caret(Motion::DocEnd, true);
        assert_eq!(pair.editing.selected_text().as_deref(), Some("f"));
        pair.editing.move_caret(Motion::PageUp(10), false);
        assert_eq!(pair.editing.selection().head, Pos::new(0, 3));
    }

    #[test]
    fn whole_lines_and_words_select() {
        let mut pair = Pair::new("one 둘\nlast");
        pair.editing.select_line(0);
        assert_eq!(pair.editing.selected_text().as_deref(), Some("one 둘\n"));
        pair.editing.select_line(1);
        assert_eq!(pair.editing.selected_text().as_deref(), Some("last"));
        let (start, end) = pair.editing.word_at(Pos::new(0, 5));
        pair.editing.select(start, end);
        assert_eq!(pair.editing.selected_text().as_deref(), Some("둘"));
    }

    fn remote(line: u32, from: u32, to: u32, text: &str) -> Change {
        Change {
            range: Some(Range {
                start: Position {
                    line,
                    character: from,
                },
                end: Position {
                    line,
                    character: to,
                },
            }),
            text: text.to_owned(),
        }
    }

    #[test]
    fn 다른_기기의_편집은_캐럿을_글과_함께_옮긴다() {
        let mut editing = Editing::new("가나다\nxyz");
        editing.place(Pos::new(1, 2), false);
        // An insert on an earlier line shifts the caret down a line.
        editing.apply_remote(&[remote(0, 0, 0, "새 줄\n")]);
        assert_eq!(editing.buffer().line(0), "새 줄");
        assert_eq!(editing.selection().head, Pos::new(2, 2));
        // An insert before the caret on its line shifts it right; UTF-16 columns count.
        editing.apply_remote(&[remote(2, 0, 0, "한")]);
        assert_eq!(editing.selection().head, Pos::new(2, 5));
        // An insert after the caret leaves it.
        editing.apply_remote(&[remote(2, 4, 4, "!")]);
        assert_eq!(editing.selection().head, Pos::new(2, 5));
        assert_eq!(editing.buffer().line(2), "한xyz!");
        // Text around the caret removed puts it at the end of the replacement.
        editing.apply_remote(&[remote(2, 0, 4, "q")]);
        assert_eq!(editing.selection().head, Pos::new(2, 1));
        assert_eq!(editing.buffer().line(1), "가나다");
        // A whole-text change keeps the caret inside the new text.
        editing.apply_remote(&[Change {
            range: None,
            text: "a".to_owned(),
        }]);
        assert_eq!(editing.selection().head, Pos::new(0, 1));
        assert_eq!(editing.undo(), Vec::<Change>::new());
    }

    #[test]
    fn reset_keeps_the_caret_inside_and_drops_history() {
        let mut pair = Pair::new("");
        pair.type_text("hello");
        pair.editing.reset("hi");
        assert_eq!(pair.editing.selection().head, Pos::new(0, 2));
        assert_eq!(pair.editing.undo(), Vec::<Change>::new());
    }

    fn range(a: (u32, u32), b: (u32, u32)) -> Range {
        Range {
            start: Position {
                line: a.0,
                character: a.1,
            },
            end: Position {
                line: b.0,
                character: b.1,
            },
        }
    }

    #[test]
    fn 자동_완성_편집은_utf16_범위로_한_번에_되돌린다() {
        // `😀 Has` then the caret: the emoji is two UTF-16 units and four bytes.
        let mut pair = Pair::new("fn main() {}\n😀 Has");
        pair.editing.place(Pos::new(1, 8), false);
        let edits = [
            (range((1, 3), (1, 6)), "HashMap".to_owned()),
            (
                range((0, 0), (0, 0)),
                "use std::collections::HashMap;\n".to_owned(),
            ),
        ];
        let changes = pair.editing.apply_edits(&edits, None);
        pair.send(&changes);
        assert_eq!(
            pair.text(),
            "use std::collections::HashMap;\nfn main() {}\n😀 HashMap"
        );
        // The caret follows the main edit down the inserted line.
        assert_eq!(pair.editing.selection().head, Pos::new(2, 12));
        pair.undo();
        assert_eq!(pair.text(), "fn main() {}\n😀 Has");
        pair.redo();
        assert_eq!(pair.editing.selection().head, Pos::new(2, 12));
    }

    #[test]
    fn 스니펫_캐럿과_겹치는_추가_편집을_다룬다() {
        let mut pair = Pair::new("한글 le");
        let edits = [
            (range((0, 3), (0, 5)), "length(\n)".to_owned()),
            // Overlaps the main edit, so it is left out.
            (range((0, 4), (0, 5)), "x".to_owned()),
            // Changes nothing.
            (range((0, 0), (0, 0)), String::new()),
        ];
        let changes = pair.editing.apply_edits(&edits, Some(7));
        assert_eq!(changes.len(), 1);
        pair.send(&changes);
        assert_eq!(pair.text(), "한글 length(\n)");
        // Byte 7 of the text is after `(`: the caret stays on the first line.
        assert_eq!(pair.editing.selection().head, Pos::new(0, 14));
        let caret = pair
            .editing
            .apply_edits(&[(range((1, 0), (1, 0)), "a\nbc".to_owned())], Some(4));
        pair.send(&caret);
        assert_eq!(pair.editing.selection().head, Pos::new(2, 2));
        assert_eq!(pair.editing.apply_edits(&[], None), []);
    }
}
