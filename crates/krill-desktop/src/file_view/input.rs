//! Keyboard, mouse, and IME input of the [`FileView`].

use std::ops::Range;
use std::time::Instant;

use gpui::{
    Bounds, ClipboardItem, Context, DispatchPhase, Entity, EntityInputHandler, KeyDownEvent,
    MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, Pixels, Point, UTF16Selection,
    Window, point, px, size,
};
use krill_protocol::text::Change;

use super::buffer::Pos;
use super::editing::{Editing, Motion, TAB, Unit};
use super::history::EditKind;
use super::keymap::{self, Command};
use super::{FileView, FileViewEvent, LIST_PAD, State, lines, shape};
use crate::keys::KeyInput;

/// Whether the platform uses Command-based shortcuts.
const MAC: bool = cfg!(target_os = "macos");

impl FileView {
    pub(super) fn key_down(
        &mut self,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        // While the IME composes, it owns the keys; the committed text arrives
        // through replace_text_in_range. Keys typed in the find bar are its own.
        if self.marked.is_some() || !self.focus.is_focused(window) {
            return;
        }
        if !matches!(self.state, State::Ready(_)) {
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
        self.dismiss_hover(cx);
        if self.lsp_key(&input, MAC, window, cx) {
            cx.stop_propagation();
            return;
        }
        let Some(command) = keymap::command(&input, MAC) else {
            return;
        };
        let State::Ready(doc) = &self.state else {
            return;
        };
        // Escape with nothing selected closes the find bar, else it belongs to
        // whoever is around the editor.
        if command == Command::Collapse && doc.editing.selection().is_empty() {
            if self.finding() {
                cx.stop_propagation();
                self.close_find(window, cx);
            }
            return;
        }
        cx.stop_propagation();
        // Deleting a letter narrows the completion word; any other command ends it.
        let narrows = command == Command::Backspace(Unit::Char);
        if !narrows {
            self.dismiss_completion(cx);
        }
        self.run(command, window, cx);
        if narrows {
            let _enough = self.refilter_completion(cx);
        }
    }

    fn run(&mut self, command: Command, window: &mut Window, cx: &mut Context<'_, Self>) {
        let rows = self.page_rows();
        match command {
            Command::Move(motion, extend) => {
                let motion = match motion {
                    Motion::PageUp(_) => Motion::PageUp(rows),
                    Motion::PageDown(_) => Motion::PageDown(rows),
                    other => other,
                };
                self.caret(window, cx, |editing| editing.move_caret(motion, extend));
            }
            Command::Collapse => self.caret(window, cx, |editing| {
                editing.place(editing.selection().head, false);
            }),
            Command::SelectAll => self.caret(window, cx, Editing::select_all),
            Command::Newline => self.edit(window, cx, Editing::newline),
            Command::Tab => self.edit(window, cx, |editing, now| {
                editing.insert(TAB, EditKind::Typing, now)
            }),
            Command::Backspace(unit) => {
                self.edit(window, cx, |editing, now| editing.backspace(unit, now));
            }
            Command::Delete(unit) => {
                self.edit(window, cx, |editing, now| editing.delete(unit, now));
            }
            Command::Undo => self.edit(window, cx, |editing, _| editing.undo()),
            Command::Redo => self.edit(window, cx, |editing, _| editing.redo()),
            Command::Copy => self.copy(cx),
            Command::Cut => self.cut(window, cx),
            Command::Paste => self.paste(window, cx),
            Command::Save => self.save(cx),
            Command::FindStep(forward) if self.finding() => self.find_step(forward, cx),
            Command::Find | Command::FindStep(_) => self.open_find(window, cx),
        }
    }

    /// Lines a page move goes: the lines on screen less one.
    fn page_rows(&self) -> usize {
        let height = f32::from(self.scroll.0.borrow().base_handle.bounds().size.height);
        let line_height = f32::from(self.line_height());
        lines::line_at(height - 2.0 * LIST_PAD, line_height, usize::MAX)
            .saturating_sub(1)
            .max(1)
    }

    /// Moves the caret or selection without changing the text.
    fn caret(
        &mut self,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
        update: impl FnOnce(&mut Editing),
    ) {
        if let State::Ready(doc) = &mut self.state {
            update(&mut doc.editing);
            self.after_input(window, cx);
        }
    }

    /// Changes the text with `apply` unless editing is blocked, and queues the changes.
    pub(super) fn edit(
        &mut self,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
        apply: impl FnOnce(&mut Editing, Instant) -> Vec<Change>,
    ) {
        let State::Ready(doc) = &mut self.state else {
            return;
        };
        // The notice under the header says why typing does nothing.
        if doc.sync.blocked().is_some() {
            return;
        }
        let changes = apply(&mut doc.editing, Instant::now());
        if !changes.is_empty() {
            let was_dirty = doc.sync.dirty();
            doc.changed(&changes);
            self.intel.edited(&changes);
            doc.sync.edited(changes);
            if !was_dirty {
                cx.emit(FileViewEvent::DirtyChanged);
            }
            self.schedule_pump(cx);
        }
        self.after_input(window, cx);
    }

    /// Shows the caret, keeps it on screen, and redraws.
    fn after_input(&mut self, window: &Window, cx: &mut Context<'_, Self>) {
        if self.blink.input(Instant::now()) {
            Self::start_blink(cx);
        }
        self.reveal(window);
        cx.notify();
    }

    fn copy(&self, cx: &mut Context<'_, Self>) {
        if let State::Ready(doc) = &self.state
            && let Some(text) = doc.editing.selected_text()
        {
            cx.write_to_clipboard(ClipboardItem::new_string(text));
        }
    }

    fn cut(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let State::Ready(doc) = &self.state else {
            return;
        };
        if doc.sync.blocked().is_some() {
            return;
        }
        self.copy(cx);
        self.edit(window, cx, |editing, now| {
            editing.insert("", EditKind::Other, now)
        });
    }

    fn paste(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) else {
            return;
        };
        let text = clean(&text);
        if !text.is_empty() {
            self.edit(window, cx, |editing, now| {
                editing.insert(&text, EditKind::Other, now)
            });
        }
    }

    /// Scrolls so the caret is on screen.
    fn reveal(&self, window: &Window) {
        let _shown = self.reveal_axes(window, true);
    }

    /// Scrolls sideways to the caret once the list has a size, after a jump or a find.
    ///
    /// The vertical part of a jump is left to the list's deferred scroll, which also
    /// works before the first layout; this only asks for another frame while the
    /// list has no size yet, a bounded number of times.
    pub(super) fn reveal_sideways(&mut self, window: &mut Window) {
        if self.reveal_x == 0 {
            return;
        }
        if self.reveal_axes(window, false) {
            self.reveal_x = 0;
        } else {
            self.reveal_x -= 1;
            window.request_animation_frame();
        }
    }

    /// Scrolls so the caret is on screen, sideways only unless `vertical` is set.
    ///
    /// Returns `false` when the list has no size yet.
    fn reveal_axes(&self, window: &Window, vertical: bool) -> bool {
        let State::Ready(doc) = &self.state else {
            return true;
        };
        let head = doc.editing.selection().head;
        let (line, index) = super::caret_line(doc, self.marked.as_deref());
        let caret_x = f32::from(shape(window, line, px(self.font_size)).x_for_index(index));
        let line_height = f32::from(self.line_height());
        let state = self.scroll.0.borrow();
        let base = &state.base_handle;
        let bounds = base.bounds();
        let offset = base.offset();
        let height = f32::from(bounds.size.height) - 2.0 * LIST_PAD;
        let width = f32::from(bounds.size.width);
        if height <= 0.0 || width <= 0.0 {
            return false;
        }
        let top = if vertical {
            lines::scroll_to_show(
                -f32::from(offset.y),
                height,
                lines::line_top(head.line, line_height),
                line_height,
            )
            .max(0.0)
        } else {
            -f32::from(offset.y)
        };
        let gutter = f32::from(self.geometry.gutter);
        let margin = 2.0 * f32::from(self.geometry.char_width);
        let mut left = lines::scroll_to_show(
            -f32::from(offset.x),
            width,
            gutter + caret_x - margin,
            2.0 * margin,
        );
        // Near the start of a line, show the line numbers too.
        if (left + f32::from(offset.x)).abs() > f32::EPSILON && gutter + caret_x + margin <= width {
            left = 0.0;
        }
        base.set_offset(point(px(-left.max(0.0)), px(-top)));
        true
    }

    /// The text position under window point `at`, the nearest one past the line's ends.
    fn pos_at(&self, at: Point<Pixels>, window: &Window) -> Option<Pos> {
        self.pos_for(at, window, false)
    }

    /// The text position of the character under window point `at`, if one is there.
    pub(super) fn pos_under(&self, at: Point<Pixels>, window: &Window) -> Option<Pos> {
        self.pos_for(at, window, true)
    }

    fn pos_for(&self, at: Point<Pixels>, window: &Window, exact: bool) -> Option<Pos> {
        let State::Ready(doc) = &self.state else {
            return None;
        };
        let (bounds, offset) = {
            let state = self.scroll.0.borrow();
            (state.base_handle.bounds(), state.base_handle.offset())
        };
        if exact && !bounds.contains(&at) {
            return None;
        }
        let y = f32::from(at.y - bounds.origin.y - offset.y) - LIST_PAD;
        let line_height = f32::from(self.line_height());
        let count = doc.editing.buffer().line_count();
        if exact && (y < 0.0 || y >= lines::line_top(count, line_height)) {
            return None;
        }
        let line = lines::line_at(y, line_height, count);
        let x = at.x - bounds.origin.x - offset.x - self.geometry.gutter;
        let source = doc.line(line);
        let drawn = lines::paint_line(source, &[]).text;
        let shaped = shape(window, drawn, px(self.font_size));
        let index = if exact {
            shaped.index_for_x(x)?
        } else {
            shaped.closest_index_for_x(x.max(px(0.0)))
        };
        Some(Pos::new(line, lines::source_col(source, index)))
    }

    pub(super) fn mouse_down(
        &mut self,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.focus.focus(window, cx);
        self.dismiss_popups(cx);
        let Some(pos) = self.pos_at(event.position, window) else {
            return;
        };
        // ⌘-click (Ctrl-click elsewhere) goes to the definition of what was clicked.
        if event.click_count <= 1 && event.modifiers.secondary(cx) && !event.modifiers.shift {
            self.caret(window, cx, |editing| editing.place(pos, false));
            self.go_to_definition(pos, cx);
            return;
        }
        let extend = event.modifiers.shift;
        self.caret(window, cx, |editing| match event.click_count {
            0 | 1 => editing.place(pos, extend),
            2 => {
                let (start, end) = editing.word_at(pos);
                editing.select(start, end);
            }
            _ => editing.select_line(pos.line),
        });
        self.dragging = event.click_count <= 1;
    }

    /// Extends the selection to `position` while the button is held.
    fn drag_to(&mut self, position: Point<Pixels>, window: &Window, cx: &mut Context<'_, Self>) {
        let Some(pos) = self.pos_at(position, window) else {
            return;
        };
        let State::Ready(doc) = &mut self.state else {
            return;
        };
        if doc.editing.selection().head != pos {
            doc.editing.place(pos, true);
            self.after_input(window, cx);
        }
    }

    /// The caret's bounds in the window, for the IME candidate window.
    fn caret_bounds(&self) -> Option<Bounds<Pixels>> {
        let State::Ready(doc) = &self.state else {
            return None;
        };
        let head = doc.editing.selection().head;
        let (origin, offset) = {
            let state = self.scroll.0.borrow();
            (
                state.base_handle.bounds().origin,
                state.base_handle.offset(),
            )
        };
        let line_height = self.line_height();
        let top = px(lines::line_top(head.line, f32::from(line_height)) + LIST_PAD);
        Some(Bounds::new(
            point(
                origin.x + offset.x + self.geometry.gutter + self.geometry.caret_x,
                origin.y + offset.y + top,
            ),
            size(self.geometry.char_width, line_height),
        ))
    }

    fn marked_len(&self) -> usize {
        self.marked
            .as_deref()
            .map_or(0, |text| text.encode_utf16().count())
    }
}

/// Follows a drag that started in `view` anywhere in the window until the button is released.
pub(super) fn track_drag(view: &Entity<FileView>, window: &mut Window) {
    let moved = view.clone();
    window.on_mouse_event(move |event: &MouseMoveEvent, phase, window, cx| {
        if phase != DispatchPhase::Bubble {
            return;
        }
        moved.update(cx, |this, cx| {
            if event.dragging() {
                this.drag_to(event.position, window, cx);
            } else {
                // The release happened where no listener saw it.
                this.dragging = false;
            }
        });
    });
    let released = view.clone();
    window.on_mouse_event(move |event: &MouseUpEvent, phase, _window, cx| {
        if phase == DispatchPhase::Bubble && event.button == MouseButton::Left {
            released.update(cx, |this, _| this.dragging = false);
        }
    });
}

/// Prepares pasted or committed text: other control characters than line breaks and tabs go.
fn clean(text: &str) -> String {
    text.chars()
        .filter(|&ch| !ch.is_control() || matches!(ch, '\n' | '\r' | '\t'))
        .collect()
}

impl EntityInputHandler for FileView {
    fn text_for_range(
        &mut self,
        range: Range<usize>,
        adjusted: &mut Option<Range<usize>>,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<String> {
        let units: Vec<u16> = self
            .marked
            .as_deref()
            .unwrap_or_default()
            .encode_utf16()
            .collect();
        let end = range.end.min(units.len());
        let start = range.start.min(end);
        *adjusted = Some(start..end);
        String::from_utf16(units.get(start..end)?).ok()
    }

    fn selected_text_range(
        &mut self,
        _ignore_disabled_input: bool,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<UTF16Selection> {
        let len = self.marked_len();
        Some(UTF16Selection {
            range: len..len,
            reversed: false,
        })
    }

    fn marked_text_range(
        &self,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<Range<usize>> {
        self.marked.as_ref().map(|_| 0..self.marked_len())
    }

    fn unmark_text(&mut self, _window: &mut Window, cx: &mut Context<'_, Self>) {
        self.marked = None;
        cx.notify();
    }

    fn replace_text_in_range(
        &mut self,
        _range: Option<Range<usize>>,
        text: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.marked = None;
        let text = clean(text);
        if text.is_empty() {
            cx.notify();
            return;
        }
        self.edit(window, cx, |editing, now| {
            editing.insert(&text, EditKind::Typing, now)
        });
        self.typed(&text, cx);
    }

    fn replace_and_mark_text_in_range(
        &mut self,
        _range: Option<Range<usize>>,
        text: &str,
        _selected: Option<Range<usize>>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let State::Ready(doc) = &self.state else {
            return;
        };
        // Composing where nothing can be typed would only show text that is then dropped.
        if doc.sync.blocked().is_some() {
            self.marked = None;
            return;
        }
        // Composition replaces the selection as soon as it starts, like typed text.
        if !text.is_empty() && !doc.editing.selection().is_empty() {
            self.edit(window, cx, |editing, now| {
                editing.insert("", EditKind::Typing, now)
            });
        }
        self.marked = (!text.is_empty()).then(|| text.to_owned());
        self.after_input(window, cx);
    }

    fn bounds_for_range(
        &mut self,
        _range: Range<usize>,
        element: Bounds<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<Bounds<Pixels>> {
        self.caret_bounds()
            .or_else(|| Some(Bounds::new(element.origin, size(px(1.0), px(16.0)))))
    }

    fn character_index_for_point(
        &mut self,
        _point: Point<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<usize> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pasted_text_keeps_breaks_and_tabs_only() {
        assert_eq!(clean("a\r\n\tb\u{7}c\u{1b}"), "a\r\n\tbc");
    }
}
