//! Terminal screen state turned into styled text runs for drawing.

pub mod color;
pub mod selection;

use std::num::NonZeroU16;

use color::{BACKGROUND, FOREGROUND, Rgb};

/// A stretch of cells on one row that share the same style.
///
/// A wide character always forms a run of its own so the view can place it
/// on its column even when the font draws it narrower or wider than two cells.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Run {
    /// Text of the cells, with wide characters counted once.
    pub text: String,
    /// Foreground color after applying inverse video.
    pub fg: Rgb,
    /// Background color after applying inverse video.
    pub bg: Rgb,
    /// Whether the text is bold.
    pub bold: bool,
    /// Column the run starts at.
    pub col: u16,
    /// Number of terminal columns the run covers.
    pub cells: u16,
}

#[derive(Clone, Copy, Eq, PartialEq)]
struct Style {
    fg: Rgb,
    bg: Rgb,
    bold: bool,
}

/// Most history lines each terminal keeps above the visible screen.
pub const SCROLLBACK_LINES: usize = 10_000;

/// What a call to [`TermGrid::feed`] did besides drawing new output.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct FeedEffect {
    /// Whether the oldest history lines may have been dropped to stay under the cap.
    pub history_trimmed: bool,
}

/// A terminal screen fed with output bytes.
pub struct TermGrid {
    parser: vt100::Parser,
    /// Lines the view is scrolled up from the bottom; 0 follows new output.
    offset: usize,
}

fn dimension(value: u16) -> NonZeroU16 {
    NonZeroU16::new(value).unwrap_or(NonZeroU16::MIN)
}

impl TermGrid {
    /// Creates an empty screen; zero sizes become one row or column.
    #[must_use]
    pub fn new(rows: u16, cols: u16) -> Self {
        Self {
            parser: vt100::Parser::new(dimension(rows), dimension(cols), SCROLLBACK_LINES),
            offset: 0,
        }
    }

    /// Parses terminal output, keeping the viewed lines in place while scrolled up.
    pub fn feed(&mut self, bytes: &[u8]) -> FeedEffect {
        let before_len = self.history_len();
        let old_offset = self.offset;
        // Only a full history can trim, and at offset 0 only a snapshot shows it.
        let before_screen = (before_len == SCROLLBACK_LINES && old_offset == 0)
            .then(|| self.parser.screen().contents_formatted());
        self.parser.process(bytes);
        let full = before_len == SCROLLBACK_LINES && self.history_len() == SCROLLBACK_LINES;
        // While scrolled up vt100 moves its own offset to keep the viewed rows put.
        let changed = if old_offset > 0 {
            self.offset = self.parser.screen().scrollback();
            full && self.offset > old_offset
        } else {
            full && before_screen
                .is_some_and(|before| before != self.parser.screen().contents_formatted())
        };
        self.apply_offset();
        FeedEffect {
            history_trimmed: changed,
        }
    }

    /// Clears the screen and all modes, keeping the size.
    pub fn reset(&mut self) {
        let (rows, cols) = self.parser.screen().size();
        self.parser = vt100::Parser::new(rows, cols, SCROLLBACK_LINES);
        self.offset = 0;
    }

    /// Scrolls the view by `lines`; positive goes up into older output.
    pub fn scroll_by(&mut self, lines: i32) {
        let target = i64::try_from(self.offset)
            .unwrap_or(i64::MAX)
            .saturating_add(i64::from(lines));
        let max = i64::try_from(self.history_len()).unwrap_or(i64::MAX);
        self.offset = usize::try_from(target.clamp(0, max)).unwrap_or(0);
        self.apply_offset();
    }

    /// Returns the view to the live bottom of the screen.
    pub fn scroll_to_bottom(&mut self) {
        self.offset = 0;
        self.apply_offset();
    }

    /// Returns how many lines the view is scrolled up from the bottom.
    #[must_use]
    pub fn scroll_offset(&self) -> usize {
        self.offset
    }

    /// Returns how many history lines exist above the screen; 0 on the alternate screen.
    #[must_use]
    pub fn history_len(&self) -> usize {
        self.parser.screen().scrollback_len()
    }

    /// Whether the program uses the alternate screen.
    #[must_use]
    pub fn alternate_screen(&self) -> bool {
        self.parser.screen().alternate_screen()
    }

    /// Whether the program asked for bracketed paste.
    #[must_use]
    pub fn bracketed_paste(&self) -> bool {
        self.parser.screen().bracketed_paste()
    }

    /// Returns the mouse reporting mode and encoding the program asked for.
    #[must_use]
    pub fn mouse_mode(&self) -> (vt100::MouseProtocolMode, vt100::MouseProtocolEncoding) {
        let screen = self.parser.screen();
        (
            screen.mouse_protocol_mode(),
            screen.mouse_protocol_encoding(),
        )
    }

    /// Clamps the offset to the history and moves the parser view there.
    fn apply_offset(&mut self) {
        self.offset = self.offset.min(self.history_len());
        self.parser.screen_mut().set_scrollback(self.offset);
    }

    /// Changes the screen size; zero sizes become one row or column.
    pub fn resize(&mut self, rows: u16, cols: u16) {
        self.parser.set_size(dimension(rows), dimension(cols));
        // vt100 drops its scroll offset on resize, so the view jumps to the bottom.
        self.offset = 0;
    }

    /// Returns the screen size as `(rows, cols)`.
    #[must_use]
    pub fn size(&self) -> (u16, u16) {
        let (rows, cols) = self.parser.screen().size();
        (rows.get(), cols.get())
    }

    /// Returns the cursor as `(row, col)`, or `None` while it is hidden or scrolled away.
    #[must_use]
    pub fn cursor(&self) -> Option<(u16, u16)> {
        let screen = self.parser.screen();
        (self.offset == 0 && !screen.hide_cursor()).then(|| screen.cursor_position())
    }

    /// Whether arrow keys should use application cursor sequences.
    #[must_use]
    pub fn application_cursor(&self) -> bool {
        self.parser.screen().application_cursor()
    }

    /// Returns every visible row, at the current view position, as runs of identically styled cells.
    #[must_use]
    pub fn lines(&self) -> Vec<Vec<Run>> {
        let (rows, cols) = self.size();
        (0..rows).map(|row| self.line(row, cols)).collect()
    }

    fn line(&self, row: u16, cols: u16) -> Vec<Run> {
        let screen = self.parser.screen();
        let mut runs: Vec<Run> = Vec::new();
        for col in 0..cols {
            let Some(cell) = screen.cell(row, col) else {
                continue;
            };
            if cell.is_wide_continuation() {
                continue;
            }
            let style = style_of(cell);
            let width = if cell.is_wide() { 2 } else { 1 };
            let text = if cell.has_contents() {
                cell.contents()
            } else {
                " "
            };
            match runs.last_mut() {
                Some(last) if last.style() == style && width == 1 && !last.wide() => {
                    last.text.push_str(text);
                    last.cells += width;
                }
                _ => runs.push(Run {
                    text: text.to_owned(),
                    fg: style.fg,
                    bg: style.bg,
                    bold: style.bold,
                    col,
                    cells: width,
                }),
            }
        }
        runs
    }
}

impl Run {
    /// Whether the run is a single wide character.
    #[must_use]
    pub fn wide(&self) -> bool {
        self.cells == 2 && self.text.chars().count() == 1
    }

    fn style(&self) -> Style {
        Style {
            fg: self.fg,
            bg: self.bg,
            bold: self.bold,
        }
    }
}

fn style_of(cell: &vt100::Cell) -> Style {
    let fg = color::resolve(cell.fgcolor(), FOREGROUND);
    let bg = color::resolve(cell.bgcolor(), BACKGROUND);
    let (fg, bg) = if cell.inverse() { (bg, fg) } else { (fg, bg) };
    Style {
        fg,
        bg,
        bold: cell.bold(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grid(bytes: &[u8]) -> TermGrid {
        let mut grid = TermGrid::new(4, 10);
        let _effect = grid.feed(bytes);
        grid
    }

    fn first_line(grid: &TermGrid) -> Vec<Run> {
        grid.lines().into_iter().next().unwrap()
    }

    #[test]
    fn plain_text_is_one_run() {
        let line = first_line(&grid(b"hi"));
        assert_eq!(line.len(), 1);
        assert_eq!(line[0].text, "hi        ");
        assert_eq!(line[0].fg, FOREGROUND);
        assert_eq!(line[0].bg, BACKGROUND);
        assert_eq!(line[0].cells, 10);
    }

    #[test]
    fn sgr_color_splits_runs() {
        let line = first_line(&grid(b"a\x1b[31mb\x1b[0m"));
        assert_eq!(line[0].text, "a");
        assert_eq!(line[1].text, "b");
        assert_eq!(line[1].fg, color::resolve(vt100::Color::Idx(1), FOREGROUND));
    }

    #[test]
    fn inverse_swaps_colors() {
        let line = first_line(&grid(b"\x1b[7mx"));
        assert_eq!(line[0].fg, BACKGROUND);
        assert_eq!(line[0].bg, FOREGROUND);
    }

    #[test]
    fn wide_chars_skip_continuation_cells() {
        let line = first_line(&grid("가나a".as_bytes()));
        assert_eq!(line.len(), 3);
        assert_eq!(
            (line[0].text.as_str(), line[0].col, line[0].cells),
            ("가", 0, 2)
        );
        assert!(line[0].wide());
        assert_eq!(
            (line[1].text.as_str(), line[1].col, line[1].cells),
            ("나", 2, 2)
        );
        assert_eq!(
            (line[2].text.as_str(), line[2].col, line[2].cells),
            ("a     ", 4, 6)
        );
        assert!(!line[2].wide());
    }

    #[test]
    fn hidden_cursor_is_none() {
        assert_eq!(grid(b"ab").cursor(), Some((0, 2)));
        assert_eq!(grid(b"\x1b[?25l").cursor(), None);
    }

    #[test]
    fn decckm_sets_application_cursor() {
        assert!(!grid(b"").application_cursor());
        assert!(grid(b"\x1b[?1h").application_cursor());
    }

    #[test]
    fn reset_clears_screen() {
        let mut grid = grid(b"\x1b[?1hhello");
        grid.reset();
        assert!(
            grid.lines()
                .iter()
                .flatten()
                .all(|run| run.text.trim().is_empty())
        );
        assert!(!grid.application_cursor());
        assert_eq!(grid.size(), (4, 10));
    }

    #[test]
    fn resize_and_zero_sizes() {
        let mut grid = TermGrid::new(0, 0);
        assert_eq!(grid.size(), (1, 1));
        grid.resize(3, 7);
        assert_eq!(grid.size(), (3, 7));
        assert_eq!(grid.lines().len(), 3);
    }

    fn text_grid(rows: u16, lines: usize) -> TermGrid {
        let mut grid = TermGrid::new(rows, 10);
        for n in 1..=lines {
            let _effect = grid.feed(format!("{n}\r\n").as_bytes());
        }
        grid
    }

    fn top_number(grid: &TermGrid) -> usize {
        let line = first_line(grid);
        line[0].text.trim().parse().unwrap()
    }

    fn bottom_text(grid: &TermGrid) -> String {
        let lines = grid.lines();
        lines
            .iter()
            .rev()
            .find_map(|runs| {
                let text: String = runs.iter().map(|run| run.text.as_str()).collect();
                let text = text.trim().to_owned();
                (!text.is_empty()).then_some(text)
            })
            .unwrap_or_default()
    }

    #[test]
    fn scrollback_keeps_lines_up_to_cap() {
        let grid = text_grid(24, SCROLLBACK_LINES + 100);
        assert_eq!(grid.history_len(), SCROLLBACK_LINES);
    }

    #[test]
    fn scroll_up_shows_older_lines() {
        let mut grid = text_grid(4, 100);
        let before = top_number(&grid);
        grid.scroll_by(10);
        assert_eq!(top_number(&grid), before - 10);
    }

    #[test]
    fn new_output_keeps_view_when_scrolled_up() {
        let mut grid = text_grid(4, 100);
        grid.scroll_by(5);
        let top = top_number(&grid);
        let _effect = grid.feed(b"a\r\nb\r\nc\r\n");
        assert_eq!(grid.scroll_offset(), 8);
        assert_eq!(top_number(&grid), top);
    }

    #[test]
    fn new_output_follows_when_at_bottom() {
        let mut grid = text_grid(4, 100);
        let _effect = grid.feed(b"new");
        assert_eq!(grid.scroll_offset(), 0);
        assert_eq!(bottom_text(&grid), "new");
    }

    #[test]
    fn scroll_is_clamped() {
        let mut grid = text_grid(4, 100);
        grid.scroll_by(i32::MAX);
        assert_eq!(grid.scroll_offset(), grid.history_len());
        grid.scroll_by(i32::MIN);
        assert_eq!(grid.scroll_offset(), 0);
    }

    #[test]
    fn alternate_screen_has_no_history() {
        let mut grid = text_grid(4, 100);
        let _effect = grid.feed(b"\x1b[?1049h");
        assert!(grid.alternate_screen());
        assert_eq!(grid.history_len(), 0);
        grid.scroll_by(5);
        assert_eq!(grid.scroll_offset(), 0);
    }

    #[test]
    fn cursor_hidden_while_scrolled_up() {
        let mut grid = text_grid(4, 100);
        assert!(grid.cursor().is_some());
        grid.scroll_by(3);
        assert_eq!(grid.cursor(), None);
        grid.scroll_to_bottom();
        assert!(grid.cursor().is_some());
    }

    #[test]
    fn trimmed_reported_only_when_history_full() {
        let mut grid = text_grid(4, 100);
        assert!(!grid.feed(b"x\r\n").history_trimmed);
        let mut full = text_grid(4, SCROLLBACK_LINES + 10);
        assert_eq!(full.history_len(), SCROLLBACK_LINES);
        assert!(full.feed(b"y\r\n").history_trimmed);
    }

    #[test]
    fn full_history_keeps_view_when_scrolled_up() {
        let mut grid = text_grid(4, SCROLLBACK_LINES + 10);
        grid.scroll_by(5);
        let top = top_number(&grid);
        let _effect = grid.feed(b"a\r\nb\r\nc\r\n");
        assert_eq!(grid.scroll_offset(), 8);
        assert_eq!(top_number(&grid), top);
    }

    #[test]
    fn trimmed_reported_while_scrolled_up() {
        let mut grid = text_grid(4, SCROLLBACK_LINES + 10);
        grid.scroll_by(5);
        assert!(grid.feed(b"y\r\n").history_trimmed);
    }

    #[test]
    fn resize_returns_view_to_bottom() {
        let mut grid = text_grid(4, 100);
        grid.scroll_by(5);
        grid.resize(5, 12);
        assert_eq!(grid.scroll_offset(), 0);
        assert!(grid.cursor().is_some());
    }
}
