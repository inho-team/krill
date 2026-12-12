//! Terminal screen state turned into styled text runs for drawing.

pub mod color;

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

/// A terminal screen fed with output bytes.
pub struct TermGrid {
    parser: vt100::Parser,
}

fn dimension(value: u16) -> NonZeroU16 {
    NonZeroU16::new(value).unwrap_or(NonZeroU16::MIN)
}

impl TermGrid {
    /// Creates an empty screen; zero sizes become one row or column.
    #[must_use]
    pub fn new(rows: u16, cols: u16) -> Self {
        Self {
            parser: vt100::Parser::new(dimension(rows), dimension(cols), 0),
        }
    }

    /// Parses terminal output.
    pub fn feed(&mut self, bytes: &[u8]) {
        self.parser.process(bytes);
    }

    /// Clears the screen and all modes, keeping the size.
    pub fn reset(&mut self) {
        let (rows, cols) = self.parser.screen().size();
        self.parser = vt100::Parser::new(rows, cols, 0);
    }

    /// Changes the screen size; zero sizes become one row or column.
    pub fn resize(&mut self, rows: u16, cols: u16) {
        self.parser.set_size(dimension(rows), dimension(cols));
    }

    /// Returns the screen size as `(rows, cols)`.
    #[must_use]
    pub fn size(&self) -> (u16, u16) {
        let (rows, cols) = self.parser.screen().size();
        (rows.get(), cols.get())
    }

    /// Returns the cursor as `(row, col)`, or `None` while it is hidden.
    #[must_use]
    pub fn cursor(&self) -> Option<(u16, u16)> {
        let screen = self.parser.screen();
        (!screen.hide_cursor()).then(|| screen.cursor_position())
    }

    /// Whether arrow keys should use application cursor sequences.
    #[must_use]
    pub fn application_cursor(&self) -> bool {
        self.parser.screen().application_cursor()
    }

    /// Returns every row as runs of identically styled cells.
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
        grid.feed(bytes);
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
}
