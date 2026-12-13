//! Single-line text field that accepts IME composition (Korean input).

use std::ops::Range;

use gpui::{
    App, Bounds, Context, ElementInputHandler, EntityInputHandler, EventEmitter, FocusHandle,
    Focusable, IntoElement, KeyDownEvent, MouseButton, MouseDownEvent, Pixels, Render,
    UTF16Selection, Window, canvas, div, prelude::*, px, rgb,
};

use crate::grid::color::FOREGROUND;
use crate::sidebar::MUTED;

/// Editable text with a cursor that always sits on a char boundary.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FieldText {
    text: String,
    cursor: usize,
}

impl FieldText {
    /// Creates a field holding `text` with the cursor at the end.
    #[must_use]
    pub fn new(text: &str) -> Self {
        Self {
            text: text.to_owned(),
            cursor: text.len(),
        }
    }

    /// The whole text.
    #[must_use]
    pub fn text(&self) -> &str {
        &self.text
    }

    /// Byte offset of the cursor, always on a char boundary.
    #[must_use]
    pub fn cursor(&self) -> usize {
        self.cursor
    }

    /// Inserts `text` at the cursor and moves the cursor after it.
    pub fn insert(&mut self, text: &str) {
        self.text.insert_str(self.cursor, text);
        self.cursor += text.len();
    }

    /// Deletes the char before the cursor, if any.
    pub fn backspace(&mut self) {
        let Some(ch) = self.before().chars().next_back() else {
            return;
        };
        self.cursor -= ch.len_utf8();
        self.text
            .replace_range(self.cursor..self.cursor + ch.len_utf8(), "");
    }

    /// Moves the cursor one char left.
    pub fn left(&mut self) {
        if let Some(ch) = self.before().chars().next_back() {
            self.cursor -= ch.len_utf8();
        }
    }

    /// Moves the cursor one char right.
    pub fn right(&mut self) {
        if let Some(ch) = self.after().chars().next() {
            self.cursor += ch.len_utf8();
        }
    }

    /// Moves the cursor to the start.
    pub fn home(&mut self) {
        self.cursor = 0;
    }

    /// Moves the cursor to the end.
    pub fn end(&mut self) {
        self.cursor = self.text.len();
    }

    /// Text before the cursor.
    #[must_use]
    pub fn before(&self) -> &str {
        self.text.get(..self.cursor).unwrap_or_default()
    }

    /// Text after the cursor.
    #[must_use]
    pub fn after(&self) -> &str {
        self.text.get(self.cursor..).unwrap_or_default()
    }
}

/// What a [`TextField`] reports to its owner.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FieldEvent {
    /// Enter pressed outside composition; carries the text.
    Submit(String),
    /// Escape pressed.
    Cancel,
}

/// gpui single-line input that takes IME composition like the terminal view.
pub struct TextField {
    field: FieldText,
    marked: Option<String>,
    focus: FocusHandle,
}

impl EventEmitter<FieldEvent> for TextField {}

impl Focusable for TextField {
    fn focus_handle(&self, _cx: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl TextField {
    /// Creates a field holding `initial` with the cursor at the end.
    pub fn new(initial: &str, cx: &mut Context<'_, Self>) -> Self {
        Self {
            field: FieldText::new(initial),
            marked: None,
            focus: cx.focus_handle(),
        }
    }

    /// The committed text (excludes text still being composed).
    #[must_use]
    pub fn text(&self) -> &str {
        self.field.text()
    }

    /// Gives keyboard focus to the field.
    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        self.focus.focus(window, cx);
    }

    fn key_down(&mut self, event: &KeyDownEvent, _window: &mut Window, cx: &mut Context<'_, Self>) {
        // While the IME composes, it owns the keys (Enter commits the text).
        if self.marked.is_some() {
            return;
        }
        let key = event.keystroke.key.as_str();
        match key {
            "enter" => cx.emit(FieldEvent::Submit(self.field.text().to_owned())),
            "escape" => cx.emit(FieldEvent::Cancel),
            "backspace" => self.field.backspace(),
            "left" => self.field.left(),
            "right" => self.field.right(),
            "home" => self.field.home(),
            "end" => self.field.end(),
            _ => return,
        }
        cx.stop_propagation();
        cx.notify();
    }
}

impl Render for TextField {
    fn render(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let view = cx.entity();
        let focus = self.focus.clone();
        let focused = focus.is_focused(window);
        let text_color = rgb(FOREGROUND.0);
        let marked = self.marked.clone().unwrap_or_default();
        div()
            .flex()
            .flex_row()
            .items_center()
            .h(px(24.0))
            .px_2()
            .border_1()
            .border_color(rgb(MUTED))
            .text_color(text_color)
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key_down))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _: &MouseDownEvent, window, cx| this.focus(window, cx)),
            )
            .child(self.field.before().to_owned())
            .child(div().underline().child(marked))
            .children(focused.then(|| div().w(px(1.0)).h(px(14.0)).bg(text_color)))
            .child(self.field.after().to_owned())
            .child(
                canvas(
                    |_, _, _| {},
                    move |bounds, (), window, cx| {
                        window.handle_input(&focus, ElementInputHandler::new(bounds, view), cx);
                    },
                )
                .size_0(),
            )
    }
}

impl EntityInputHandler for TextField {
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
        let len = self
            .marked
            .as_deref()
            .map_or(0, |text| text.encode_utf16().count());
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
        self.marked
            .as_deref()
            .map(|text| 0..text.encode_utf16().count())
    }

    fn unmark_text(&mut self, _window: &mut Window, cx: &mut Context<'_, Self>) {
        self.marked = None;
        cx.notify();
    }

    fn replace_text_in_range(
        &mut self,
        _range: Option<Range<usize>>,
        text: &str,
        _window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.marked = None;
        // A single-line field never holds line breaks.
        let line: String = text.chars().filter(|ch| !ch.is_control()).collect();
        self.field.insert(&line);
        cx.notify();
    }

    fn replace_and_mark_text_in_range(
        &mut self,
        _range: Option<Range<usize>>,
        text: &str,
        _selected: Option<Range<usize>>,
        _window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.marked = (!text.is_empty()).then(|| text.to_owned());
        cx.notify();
    }

    fn bounds_for_range(
        &mut self,
        _range: Range<usize>,
        element: Bounds<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<Bounds<Pixels>> {
        // Anchors the IME candidate window at the field's text origin.
        Some(Bounds::new(element.origin, gpui::size(px(1.0), px(16.0))))
    }

    fn character_index_for_point(
        &mut self,
        _point: gpui::Point<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<usize> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::FieldText;

    #[test]
    fn insert_and_backspace_respect_char_boundaries() {
        let mut field = FieldText::default();
        field.insert("안녕");
        field.backspace();
        assert_eq!(field.text(), "안");
        assert_eq!(field.cursor(), "안".len());
    }

    #[test]
    fn cursor_moves_by_char() {
        let mut field = FieldText::new("a안b");
        field.left();
        field.left();
        assert_eq!(field.cursor(), 1);
        field.right();
        assert_eq!(field.cursor(), 4);
        field.home();
        field.left();
        assert_eq!(field.cursor(), 0);
        field.end();
        field.right();
        assert_eq!(field.cursor(), "a안b".len());
    }

    #[test]
    fn insert_in_middle_of_korean_text() {
        let mut field = FieldText::new("안녕");
        field.left();
        field.insert("하");
        assert_eq!(field.text(), "안하녕");
        field.backspace();
        field.backspace();
        assert_eq!(field.text(), "녕");
        assert_eq!(field.cursor(), 0);
    }

    #[test]
    fn backspace_on_empty_is_noop() {
        let mut field = FieldText::default();
        field.backspace();
        assert_eq!(field.text(), "");
    }
}
