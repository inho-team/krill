//! Text selection over the terminal history and screen.

use std::ops::Range;

use super::TermGrid;

/// A position in the terminal text; `line` counts from the first line the terminal ever had.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct Point {
    /// Line number since the terminal started; the content keeps it as the screen
    /// scrolls and as old history is dropped.
    pub line: usize,
    /// Column of the cell.
    pub col: u16,
}

/// How far a selection snaps around the points it was dragged over.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Unit {
    /// Single cells.
    Cell,
    /// Whole words.
    Word,
    /// Whole lines.
    Line,
}

/// A selection between two points, both ends included.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Selection {
    /// Where the selection started.
    pub anchor: Point,
    /// Where the selection currently ends.
    pub head: Point,
    /// Snapping unit.
    pub unit: Unit,
}

impl Selection {
    /// Returns the two ends in reading order.
    #[must_use]
    pub fn ordered(&self) -> (Point, Point) {
        if self.anchor <= self.head {
            (self.anchor, self.head)
        } else {
            (self.head, self.anchor)
        }
    }
}

/// One cell of a line as far as selection cares.
struct Slot {
    /// Byte range of the cell text in [`LineData::buf`]; empty for a cell with no contents.
    text: Range<usize>,
    wide: bool,
    continuation: bool,
}

struct LineData {
    buf: String,
    slots: Vec<Slot>,
    wrapped: bool,
}

impl LineData {
    fn slot(&self, col: u16) -> Option<&Slot> {
        self.slots.get(usize::from(col))
    }

    fn text(&self, slot: &Slot) -> &str {
        self.buf.get(slot.text.clone()).unwrap_or("")
    }

    /// Text of the cells `from..=to`, counting empty cells as spaces and wide chars once.
    fn range_text(&self, from: u16, to: u16) -> String {
        let mut row = String::new();
        for slot in (from..=to)
            .filter_map(|col| self.slot(col))
            .filter(|slot| !slot.continuation)
        {
            let cell = self.text(slot);
            row.push_str(if cell.is_empty() { " " } else { cell });
        }
        row
    }

    fn blank() -> Self {
        Self {
            buf: String::new(),
            slots: Vec::new(),
            wrapped: false,
        }
    }

    /// Moves a column that points at a wide character's second cell to its first.
    fn snap_start(&self, col: u16) -> u16 {
        match self.slot(col) {
            Some(slot) if slot.continuation => col.saturating_sub(1),
            _ => col,
        }
    }

    /// Moves a column that points at a wide character's first cell to its second.
    fn snap_end(&self, col: u16) -> u16 {
        match self.slot(col) {
            Some(slot) if slot.wide => col.saturating_add(1),
            _ => col,
        }
    }

    fn is_word(&self, col: u16) -> bool {
        self.slot(col)
            .is_some_and(|slot| self.text(slot).chars().next().is_some_and(is_word_char))
    }

    /// Walks from a word cell to the last cell of its word in one direction.
    fn scan_word(&self, mut col: u16, forward: bool) -> u16 {
        while let Some(next) = self.step(col, forward) {
            col = next;
        }
        col
    }

    fn step(&self, col: u16, forward: bool) -> Option<u16> {
        let next = if forward {
            col.checked_add(1)?
        } else {
            col.checked_sub(1)?
        };
        // A continuation cell belongs to the word of its first cell.
        (next <= self.last_col() && self.is_word(self.snap_start(next))).then_some(next)
    }

    fn last_col(&self) -> u16 {
        u16::try_from(self.slots.len().saturating_sub(1)).unwrap_or(u16::MAX)
    }
}

/// Appends one row of selected text; unjoined rows lose trailing spaces.
fn push_row(text: &mut String, row: &str, joined: bool, more: bool) {
    if joined {
        text.push_str(row);
        return;
    }
    text.push_str(row.trim_end_matches(' '));
    if more {
        text.push('\n');
    }
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || "-_./~:@%+#=?&".contains(c)
}

impl TermGrid {
    /// Converts a screen position in the current view to a [`Point`].
    #[must_use]
    pub fn point_at(&self, row: u16, col: u16) -> Point {
        Point {
            line: self.view_top().saturating_add(usize::from(row)),
            col,
        }
    }

    /// Whether any line of the selection is still kept; false once its end fell off the top.
    #[must_use]
    pub fn holds(&self, selection: &Selection) -> bool {
        selection.ordered().1.line >= self.dropped_lines()
    }

    /// Line number of the top row of the current view.
    fn view_top(&self) -> usize {
        self.dropped_lines()
            .saturating_add(self.history_len().saturating_sub(self.offset))
    }

    /// Widens the selection to its unit and returns the ordered ends.
    ///
    /// A start that fell off the top of history moves to the oldest kept line.
    /// Returns `None` when the whole selection fell off.
    pub fn expand(&mut self, selection: &Selection) -> Option<(Point, Point)> {
        if !self.holds(selection) {
            return None;
        }
        let (start, end) = selection.ordered();
        let first = self.dropped_lines();
        let start = if start.line < first {
            Point {
                line: first,
                col: 0,
            }
        } else {
            start
        };
        Some(match selection.unit {
            Unit::Cell => (self.snap_point(start, false), self.snap_point(end, true)),
            Unit::Line => {
                let last = self.line_data(end.line).last_col();
                (
                    Point {
                        line: start.line,
                        col: 0,
                    },
                    Point {
                        line: end.line,
                        col: last,
                    },
                )
            }
            Unit::Word => {
                let first = self.word_edge(start, false);
                let last = self.word_edge(end, true);
                (first, last)
            }
        })
    }

    /// Returns the selected text, joining soft-wrapped rows and trimming trailing spaces.
    pub fn selection_text(&mut self, selection: &Selection) -> String {
        let Some((start, end)) = self.expand(selection) else {
            return String::new();
        };
        let mut text = String::new();
        self.for_each_line(start.line, end.line, |line, data| {
            let from = if line == start.line { start.col } else { 0 };
            let to = if line == end.line {
                end.col
            } else {
                data.last_col()
            };
            let joined = line != end.line && data.wrapped && to == data.last_col();
            let mut row = data.range_text(from, to);
            if joined {
                // vt100 pads only empty cells that precede contentful ones.
                let empties = data
                    .slots
                    .iter()
                    .rev()
                    .take_while(|slot| slot.text.is_empty() && !slot.continuation)
                    .count();
                row.truncate(row.len().saturating_sub(empties));
            }
            push_row(&mut text, &row, joined, line != end.line);
        });
        text
    }

    /// Returns the `(row, columns)` ranges of the current view that the selection covers.
    pub fn selected_spans(&mut self, selection: &Selection) -> Vec<(u16, Range<u16>)> {
        let Some((start, end)) = self.expand(selection) else {
            return Vec::new();
        };
        let (rows, cols) = self.size();
        let top = self.view_top();
        let mut spans = Vec::new();
        for row in 0..rows {
            let line = top.saturating_add(usize::from(row));
            if line < start.line || line > end.line {
                continue;
            }
            let from = if line == start.line { start.col } else { 0 };
            let to = if line == end.line {
                end.col.saturating_add(1).min(cols)
            } else {
                cols
            };
            if from < to {
                spans.push((row, from..to));
            }
        }
        spans
    }

    fn snap_point(&mut self, point: Point, end: bool) -> Point {
        let data = self.line_data(point.line);
        let col = if end {
            data.snap_end(point.col)
        } else {
            data.snap_start(point.col)
        };
        Point {
            line: point.line,
            col: col.min(data.last_col()),
        }
    }

    fn word_edge(&mut self, point: Point, forward: bool) -> Point {
        let data = self.line_data(point.line);
        let col = data.snap_start(point.col).min(data.last_col());
        let col = if data.is_word(col) {
            data.scan_word(col, forward)
        } else {
            col
        };
        let col = if forward {
            data.snap_end(col)
        } else {
            data.snap_start(col)
        };
        Point {
            line: point.line,
            col: col.min(data.last_col()),
        }
    }

    /// Reads one line by absolute number, then puts the view back.
    fn line_data(&mut self, line: usize) -> LineData {
        let mut found = LineData::blank();
        self.for_each_line(line, line, |_, data| found = data);
        found
    }

    /// Reads lines `first..=last` one scrollback window at a time and restores the view.
    ///
    /// Line numbers count from the start of the terminal; lines that fell off
    /// the top of history are skipped.
    fn for_each_line(&mut self, first: usize, last: usize, mut visit: impl FnMut(usize, LineData)) {
        let dropped = self.dropped_lines();
        let first = first.saturating_sub(dropped);
        let Some(last) = last.checked_sub(dropped) else {
            return;
        };
        let history = self.history_len();
        let (rows, cols) = self.size();
        let mut line = first;
        while line <= last {
            let scrollback = history.saturating_sub(line);
            let base = history - scrollback;
            self.parser.screen_mut().set_scrollback(scrollback);
            let screen = self.parser.screen();
            let mut row = line - base;
            if row >= usize::from(rows) {
                // Past the end of the screen: report blank lines instead of looping.
                visit(dropped + line, LineData::blank());
                line += 1;
                continue;
            }
            let end = usize::from(rows).min(last - base + 1);
            while row < end {
                let r = u16::try_from(row).unwrap_or(u16::MAX);
                visit(dropped + base + row, read_row(screen, r, cols));
                row += 1;
            }
            line = base + row;
        }
        self.apply_offset();
    }
}

fn read_row(screen: &vt100::Screen, row: u16, cols: u16) -> LineData {
    let mut buf = String::new();
    let slots = (0..cols)
        .map(|col| {
            let start = buf.len();
            let cell = screen.cell(row, col);
            if let Some(cell) = cell.filter(|cell| cell.has_contents()) {
                buf.push_str(cell.contents());
            }
            Slot {
                text: start..buf.len(),
                wide: cell.is_some_and(vt100::Cell::is_wide),
                continuation: cell.is_some_and(vt100::Cell::is_wide_continuation),
            }
        })
        .collect();
    LineData {
        buf,
        slots,
        wrapped: screen.row_wrapped(row),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::grid::TermGrid;

    fn grid(rows: u16, cols: u16, bytes: &str) -> TermGrid {
        let mut grid = TermGrid::new(rows, cols);
        let _effect = grid.feed(bytes.as_bytes());
        grid
    }

    fn sel(a: (usize, u16), b: (usize, u16), unit: Unit) -> Selection {
        Selection {
            anchor: Point {
                line: a.0,
                col: a.1,
            },
            head: Point {
                line: b.0,
                col: b.1,
            },
            unit,
        }
    }

    #[test]
    fn cell_selection_copies_across_lines() {
        let mut g = grid(4, 10, "abc\r\ndef");
        assert_eq!(g.selection_text(&sel((0, 1), (1, 1), Unit::Cell)), "bc\nde");
    }

    #[test]
    fn selection_copies_wide_chars_once() {
        let mut g = grid(4, 10, "가나다");
        assert_eq!(g.selection_text(&sel((0, 0), (0, 5), Unit::Cell)), "가나다");
    }

    #[test]
    fn word_selection_keeps_paths() {
        let mut g = grid(4, 30, "ls ~/src/app.rs now");
        assert_eq!(
            g.selection_text(&sel((0, 8), (0, 8), Unit::Word)),
            "~/src/app.rs"
        );
    }

    #[test]
    fn word_selection_includes_hangul() {
        let mut g = grid(4, 20, "안녕 하세요");
        assert_eq!(g.selection_text(&sel((0, 1), (0, 1), Unit::Word)), "안녕");
    }

    #[test]
    fn line_selection_takes_whole_row() {
        let mut g = grid(4, 10, "abc def\r\nxyz");
        let s = sel((0, 3), (0, 3), Unit::Line);
        assert_eq!(
            g.expand(&s),
            Some((Point { line: 0, col: 0 }, Point { line: 0, col: 9 }))
        );
        assert_eq!(g.selection_text(&s), "abc def");
    }

    #[test]
    fn wrapped_rows_join_without_newline() {
        let mut g = grid(4, 5, "abcdefgh");
        assert_eq!(
            g.selection_text(&sel((0, 0), (1, 4), Unit::Cell)),
            "abcdefgh"
        );
    }

    #[test]
    fn trailing_spaces_trimmed() {
        let mut g = grid(4, 10, "ab   \r\ncd");
        assert_eq!(g.selection_text(&sel((0, 0), (1, 9), Unit::Cell)), "ab\ncd");
    }

    #[test]
    fn selection_reads_history_offscreen() {
        let mut g = TermGrid::new(4, 10);
        let text: String = (1..=100)
            .flat_map(|n| [n.to_string(), "\r\n".to_owned()])
            .collect();
        let _effect = g.feed(text.as_bytes());
        g.scroll_by(5);
        let offset = g.scroll_offset();
        assert_eq!(
            g.selection_text(&sel((0, 0), (2, 9), Unit::Cell)),
            "1\n2\n3"
        );
        assert_eq!(g.scroll_offset(), offset);
        assert_eq!(g.point_at(0, 0).line, g.history_len() - offset);
        assert_eq!(g.dropped_lines(), 0);
    }

    #[test]
    fn points_stable_when_screen_scrolls() {
        let mut g = TermGrid::new(10, 10);
        let fill: String = (0..9)
            .flat_map(|n| [format!("l{n}"), "\r\n".to_owned()])
            .collect();
        let _effect = g.feed(fill.as_bytes());
        let before = g.point_at(5, 0).line;
        let _effect = g.feed(b"x\r\n");
        let after = g.point_at(4, 0).line;
        assert_eq!(before, after);
    }

    #[test]
    fn wrapped_wide_chars_join_without_gap() {
        // The second wide char wraps because the last cell holds a wide continuation.
        let mut g = grid(4, 5, "abc가가");
        assert_eq!(
            g.selection_text(&sel((0, 0), (1, 4), Unit::Cell)),
            "abc가가"
        );
    }

    #[test]
    fn wide_char_pushed_by_empty_last_cell_keeps_line_break() {
        // vt100 does not flag this row as wrapped, so the break is a hard one.
        let mut g = grid(4, 5, "abcd가");
        assert_eq!(
            g.selection_text(&sel((0, 0), (1, 4), Unit::Cell)),
            "abcd\n가"
        );
    }

    #[test]
    fn full_history_selection_copies_quickly() {
        let mut g = TermGrid::new(24, 80);
        let total = crate::grid::SCROLLBACK_LINES + 24;
        let text: String = (0..total)
            .flat_map(|n| [format!("row{n}"), "\r\n".to_owned()])
            .collect();
        let _effect = g.feed(text.as_bytes());
        g.scroll_by(7);
        let offset = g.scroll_offset();
        let last = g.dropped_lines() + g.history_len() + 23;
        let started = std::time::Instant::now();
        let copied = g.selection_text(&sel((0, 0), (last, 79), Unit::Cell));
        eprintln!("full-history copy took {:?}", started.elapsed());
        assert_eq!(g.scroll_offset(), offset);
        let lines: Vec<&str> = copied.split('\n').collect();
        assert_eq!(lines.len(), g.history_len() + 24);
        // The output has total + 1 lines (the last one empty); the oldest is trimmed away.
        assert_eq!(lines.first().copied(), Some("row1"));
        let newest = format!("row{}", total - 1);
        assert_eq!(lines.get(lines.len() - 2).copied(), Some(newest.as_str()));
        assert_eq!(lines.last().copied(), Some(""));
    }

    #[test]
    fn spans_cover_current_view() {
        let mut g = grid(4, 10, "abc\r\ndef\r\nghi");
        let spans = g.selected_spans(&sel((0, 1), (2, 1), Unit::Cell));
        assert_eq!(spans, vec![(0, 1..10), (1, 0..10), (2, 0..2)]);
    }

    #[test]
    fn spans_extend_over_wide_end() {
        let mut g = grid(4, 10, "가나");
        let spans = g.selected_spans(&sel((0, 0), (0, 2), Unit::Cell));
        assert_eq!(spans, vec![(0, 0..4)]);
    }

    #[test]
    fn spans_follow_scrolled_view() {
        let mut g = TermGrid::new(4, 10);
        let text: String = (0..20)
            .flat_map(|n| [n.to_string(), "\r\n".to_owned()])
            .collect();
        let _effect = g.feed(text.as_bytes());
        g.scroll_by(2);
        let top = g.point_at(0, 0).line;
        let spans = g.selected_spans(&sel((top + 1, 0), (top + 2, 1), Unit::Cell));
        assert_eq!(spans, vec![(1, 0..10), (2, 0..2)]);
        assert_eq!(
            g.selected_spans(&sel((0, 0), (top - 1, 3), Unit::Cell)),
            vec![]
        );
    }

    fn full_grid() -> TermGrid {
        let mut g = TermGrid::new(4, 10);
        let text: String = (0..crate::grid::SCROLLBACK_LINES + 10)
            .flat_map(|n| [format!("row{n}"), "\r\n".to_owned()])
            .collect();
        let _effect = g.feed(text.as_bytes());
        g
    }

    #[test]
    fn selection_survives_output_at_full_history() {
        let mut g = full_grid();
        let s = Selection {
            anchor: g.point_at(1, 0),
            head: g.point_at(2, 9),
            unit: Unit::Cell,
        };
        let before = g.selection_text(&s);
        assert!(before.starts_with("row"));
        assert_eq!(g.selected_spans(&s), vec![(1, 0..10), (2, 0..10)]);
        let _effect = g.feed(b"x\r\n");
        assert!(g.holds(&s));
        assert_eq!(g.selection_text(&s), before);
        assert_eq!(g.selected_spans(&s), vec![(0, 0..10), (1, 0..10)]);
    }

    #[test]
    fn screen_only_change_at_full_history_keeps_selection() {
        let mut g = full_grid();
        let s = sel(
            (g.point_at(0, 0).line, 0),
            (g.point_at(1, 0).line, 9),
            Unit::Cell,
        );
        let before = g.selection_text(&s);
        let _effect = g.feed(b"\rspin");
        assert!(g.holds(&s));
        assert_eq!(g.selection_text(&s), before);
    }

    #[test]
    fn selection_clipped_then_dropped_as_it_falls_off() {
        let mut g = full_grid();
        g.scroll_by(i32::MAX);
        let s = Selection {
            anchor: g.point_at(0, 3),
            head: g.point_at(1, 9),
            unit: Unit::Cell,
        };
        assert_eq!(g.selection_text(&s), "7\nrow8");
        let _effect = g.feed(b"x\r\n");
        assert!(g.holds(&s));
        assert_eq!(g.selection_text(&s), "row8");
        let _effect = g.feed(b"y\r\n");
        assert!(!g.holds(&s));
        assert_eq!(g.selection_text(&s), "");
        assert_eq!(g.selected_spans(&s), vec![]);
    }
}
