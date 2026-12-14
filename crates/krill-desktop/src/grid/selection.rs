//! Text selection over the terminal history and screen.

use std::ops::Range;

use super::TermGrid;

/// A position in the terminal text; `line` counts from the top of history.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct Point {
    /// Line number from the top of history; the content keeps it as the screen scrolls.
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
    text: String,
    wide: bool,
    continuation: bool,
}

struct LineData {
    slots: Vec<Slot>,
    wrapped: bool,
}

impl LineData {
    fn slot(&self, col: u16) -> Option<&Slot> {
        self.slots.get(usize::from(col))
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
            .is_some_and(|slot| slot.text.chars().next().is_some_and(is_word_char))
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
            line: self
                .history_len()
                .saturating_sub(self.offset)
                .saturating_add(usize::from(row)),
            col,
        }
    }

    /// Widens the selection to its unit and returns the ordered ends.
    pub fn expand(&mut self, selection: &Selection) -> (Point, Point) {
        let (start, end) = selection.ordered();
        match selection.unit {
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
        }
    }

    /// Returns the selected text, joining soft-wrapped rows and trimming trailing spaces.
    pub fn selection_text(&mut self, selection: &Selection) -> String {
        let (start, end) = self.expand(selection);
        let mut text = String::new();
        for line in start.line..=end.line {
            let data = self.line_data(line);
            let from = if line == start.line { start.col } else { 0 };
            let to = if line == end.line {
                end.col
            } else {
                data.last_col()
            };
            let row: String = (from..=to)
                .filter_map(|col| data.slot(col))
                .filter(|slot| !slot.continuation)
                .map(|slot| slot.text.as_str())
                .collect();
            let joined = line != end.line && data.wrapped && to == data.last_col();
            push_row(&mut text, &row, joined, line != end.line);
        }
        text
    }

    /// Returns the `(row, columns)` ranges of the current view that the selection covers.
    pub fn selected_spans(&mut self, selection: &Selection) -> Vec<(u16, Range<u16>)> {
        let (start, end) = self.expand(selection);
        let (rows, cols) = self.size();
        let top = self.history_len().saturating_sub(self.offset);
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
        let history = self.history_len();
        let (rows, cols) = self.size();
        let (scrollback, row) = if line >= history {
            (0, line - history)
        } else {
            (history - line, 0)
        };
        self.parser.screen_mut().set_scrollback(scrollback);
        let screen = self.parser.screen();
        let in_range = u16::try_from(row).ok().filter(|row| *row < rows.max(1));
        let slots = (0..cols)
            .map(|col| {
                in_range.and_then(|row| screen.cell(row, col)).map_or_else(
                    || Slot {
                        text: " ".to_owned(),
                        wide: false,
                        continuation: false,
                    },
                    |cell| Slot {
                        text: if cell.has_contents() {
                            cell.contents().to_owned()
                        } else {
                            " ".to_owned()
                        },
                        wide: cell.is_wide(),
                        continuation: cell.is_wide_continuation(),
                    },
                )
            })
            .collect();
        let wrapped = in_range.is_some_and(|row| screen.row_wrapped(row));
        self.apply_offset();
        LineData { slots, wrapped }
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
            (Point { line: 0, col: 0 }, Point { line: 0, col: 9 })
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
}
