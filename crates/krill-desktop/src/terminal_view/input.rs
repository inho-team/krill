//! Keyboard, mouse and wheel handling for [`TerminalView`].

use gpui::{
    ClipboardItem, Context, KeyDownEvent, MouseDownEvent, Pixels, ScrollDelta, ScrollEvent, Window,
};

use super::{TerminalView, terminal_font_size};
use crate::clipboard::{self, ClipboardKey};
use crate::font_size::{self, TerminalFont};
use crate::grid::TermGrid;
use crate::grid::selection::{Selection, Unit};
use crate::keys::{self, KeyInput};
use crate::metrics::{self, Edge, PointerCell};
use crate::wheel::{self, WheelContext, WheelOutcome};

/// Windows uses Ctrl-based shortcuts where macOS uses Cmd.
const WINDOWS: bool = cfg!(windows);

/// Returns the selection unit for the `count`-th click of a quick series.
fn unit_for_clicks(count: usize) -> Unit {
    match count {
        0 | 1 => Unit::Cell,
        2 => Unit::Word,
        _ => Unit::Line,
    }
}

/// Returns the selection while its line numbers still point at the text it was made on.
///
/// It is gone once the grid started a new generation (reset or screen switch)
/// or once all of its lines fell off the top of history.
pub(super) fn live(
    selection: Option<Selection>,
    generation: u64,
    grid: &TermGrid,
) -> Option<Selection> {
    selection.filter(|selection| grid.generation() == generation && grid.holds(selection))
}

/// Drops a cell selection whose ends never moved: that was a plain click.
pub(super) fn shown(selection: Option<Selection>) -> Option<Selection> {
    selection.filter(|selection| selection.unit != Unit::Cell || selection.anchor != selection.head)
}

/// Converts a wheel delta to lines; positive scrolls toward older output.
///
/// gpui adds a positive `y` to a scroll offset to move content down, which
/// reveals what is above, so its sign already matches [`WheelState::lines`].
///
/// [`WheelState::lines`]: crate::wheel::WheelState::lines
fn wheel_lines(delta: ScrollDelta, line_height: Pixels) -> f32 {
    match delta {
        ScrollDelta::Lines(lines) => lines.y,
        ScrollDelta::Pixels(pixels) => f32::from(pixels.y) / f32::from(line_height),
    }
}

impl TerminalView {
    pub(super) fn key_down(
        &mut self,
        event: &KeyDownEvent,
        _window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        // While the IME composes, it owns the keys; the committed text arrives
        // through replace_text_in_range.
        if self.marked.is_some() {
            return;
        }
        let keystroke = &event.keystroke;
        let input = KeyInput {
            key: &keystroke.key,
            key_char: keystroke.key_char.as_deref(),
            ctrl: keystroke.modifiers.control,
            alt: keystroke.modifiers.alt,
            shift: keystroke.modifiers.shift,
            platform: keystroke.modifiers.platform,
        };
        // Clipboard and font keys come first so they never reach the program,
        // such as Ctrl+- on Windows.
        if let Some(key) = clipboard::clipboard_key(&input, WINDOWS) {
            match key {
                ClipboardKey::Copy => self.copy(cx),
                ClipboardKey::Paste => self.paste(cx),
            }
            cx.stop_propagation();
            return;
        }
        if let Some(key) = font_size::font_key(&input, WINDOWS) {
            let size = font_size::apply(terminal_font_size(cx), key);
            cx.set_global(TerminalFont(size));
            cx.refresh_windows();
            cx.stop_propagation();
            return;
        }
        if self.ended().is_some() {
            return;
        }
        let app_cursor = self.grid().application_cursor();
        if let Some(bytes) = keys::encode(&input, app_cursor) {
            self.send_input(&bytes, cx);
            cx.stop_propagation();
        }
    }

    /// Sends typed or pasted bytes after returning the view to the live bottom.
    pub(super) fn send_input(&mut self, bytes: &[u8], cx: &mut Context<'_, Self>) {
        self.grid().scroll_to_bottom();
        self.selection = None;
        self.send(bytes, cx);
        cx.notify();
    }

    fn copy(&self, cx: &mut Context<'_, Self>) {
        let mut grid = self.grid();
        let Some(selection) = shown(live(self.selection, self.selection_generation, &grid)) else {
            return;
        };
        let text = grid.selection_text(&selection);
        drop(grid);
        if !text.is_empty() {
            cx.write_to_clipboard(ClipboardItem::new_string(text));
        }
    }

    fn paste(&mut self, cx: &mut Context<'_, Self>) {
        if self.ended().is_some() {
            return;
        }
        let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) else {
            return;
        };
        if text.is_empty() {
            return;
        }
        let bytes = clipboard::paste_bytes(&text, self.grid().bracketed_paste());
        self.send_input(&bytes, cx);
    }

    /// Returns the grid cell under a window position, once the pane was laid out.
    fn pointer(&self, position: gpui::Point<Pixels>) -> Option<PointerCell> {
        let bounds = self.bounds?;
        let cell = self.cell?;
        let (rows, cols) = self.grid().size();
        Some(metrics::pointer_cell(
            f32::from(position.x - bounds.origin.x),
            f32::from(position.y - bounds.origin.y),
            (f32::from(cell.width), f32::from(cell.height)),
            (rows, cols),
        ))
    }

    pub(super) fn mouse_down(
        &mut self,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.focus(window, cx);
        let Some(at) = self.pointer(event.position) else {
            return;
        };
        let (point, generation) = {
            let grid = self.grid();
            (grid.point_at(at.row, at.col), grid.generation())
        };
        self.selection_generation = generation;
        self.selection = Some(Selection {
            anchor: point,
            head: point,
            unit: unit_for_clicks(event.click_count),
        });
        self.dragging = true;
        cx.notify();
    }

    /// Moves the selection head to `position`, scrolling a line when it is outside the pane.
    pub(super) fn drag_to(&mut self, position: gpui::Point<Pixels>, cx: &mut Context<'_, Self>) {
        if !self.dragging {
            return;
        }
        let Some(at) = self.pointer(position) else {
            return;
        };
        let selection = {
            let mut grid = self.grid();
            let Some(mut selection) = live(self.selection, self.selection_generation, &grid) else {
                return;
            };
            match at.edge {
                Edge::Above => grid.scroll_by(1),
                Edge::Below => grid.scroll_by(-1),
                Edge::Inside => {}
            }
            selection.head = grid.point_at(at.row, at.col);
            selection
        };
        if self.selection != Some(selection) || at.edge != Edge::Inside {
            self.selection = Some(selection);
            cx.notify();
        }
    }

    pub(super) fn scroll_wheel(
        &mut self,
        event: &ScrollEvent,
        _window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(cell) = self.cell else {
            return;
        };
        cx.stop_propagation();
        let lines = self.wheel.lines(wheel_lines(event.delta, cell.height));
        if lines == 0 {
            return;
        }
        let at = self.pointer(event.position).unwrap_or(PointerCell {
            row: 0,
            col: 0,
            edge: Edge::Inside,
        });
        let outcome = {
            let mut grid = self.grid();
            let (mode, encoding) = grid.mouse_mode();
            let context = WheelContext {
                mode,
                encoding,
                alternate: grid.alternate_screen(),
                app_cursor: grid.application_cursor(),
                row: at.row,
                col: at.col,
            };
            let outcome = wheel::route(lines, &context);
            if let WheelOutcome::Scroll(by) = outcome {
                grid.scroll_by(by);
            }
            outcome
        };
        match outcome {
            WheelOutcome::Scroll(_) => cx.notify(),
            WheelOutcome::Send(bytes) => {
                if self.ended().is_none() {
                    self.send(&bytes, cx);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use gpui::{point, px};

    use super::*;
    use crate::grid::selection::Point;

    #[test]
    fn click_count_picks_unit() {
        assert_eq!(unit_for_clicks(1), Unit::Cell);
        assert_eq!(unit_for_clicks(2), Unit::Word);
        assert_eq!(unit_for_clicks(3), Unit::Line);
        assert_eq!(unit_for_clicks(7), Unit::Line);
    }

    #[test]
    fn plain_click_is_not_a_selection() {
        let at = Point { line: 3, col: 4 };
        let click = Selection {
            anchor: at,
            head: at,
            unit: Unit::Cell,
        };
        assert_eq!(shown(Some(click)), None);
        let word = Selection {
            unit: Unit::Word,
            ..click
        };
        assert_eq!(shown(Some(word)), Some(word));
        let dragged = Selection {
            head: Point { line: 3, col: 5 },
            ..click
        };
        assert_eq!(shown(Some(dragged)), Some(dragged));
    }

    fn selected(grid: &TermGrid) -> Selection {
        Selection {
            anchor: grid.point_at(0, 0),
            head: grid.point_at(0, 3),
            unit: Unit::Cell,
        }
    }

    #[test]
    fn alternate_screen_switch_ends_selection() {
        let mut grid = TermGrid::new(4, 10);
        let _effect = grid.feed(b"hello\r\n");
        let selection = selected(&grid);
        let generation = grid.generation();
        assert_eq!(live(Some(selection), generation, &grid), Some(selection));
        let _effect = grid.feed(b"\x1b[?1049hvim");
        assert_eq!(live(Some(selection), generation, &grid), None);
        let _effect = grid.feed(b"\x1b[?1049l");
        assert_eq!(live(Some(selection), generation, &grid), None);
    }

    #[test]
    fn selection_lives_through_output_at_full_history() {
        let mut grid = TermGrid::new(4, 10);
        let fill = "x\r\n".repeat(crate::grid::SCROLLBACK_LINES + 10);
        let _effect = grid.feed(fill.as_bytes());
        let selection = selected(&grid);
        let generation = grid.generation();
        let _effect = grid.feed(b"\rspin");
        let _effect = grid.feed(b"y\r\n");
        assert_eq!(live(Some(selection), generation, &grid), Some(selection));
        grid.reset();
        assert_eq!(live(Some(selection), generation, &grid), None);
    }

    #[test]
    fn wheel_delta_becomes_lines() {
        let lines = wheel_lines(ScrollDelta::Lines(point(0.0, 3.0)), px(18.0));
        assert!((lines - 3.0).abs() < 1e-6);
        let pixels = wheel_lines(ScrollDelta::Pixels(point(px(0.0), px(-36.0))), px(18.0));
        assert!((pixels + 2.0).abs() < 1e-6);
    }
}
