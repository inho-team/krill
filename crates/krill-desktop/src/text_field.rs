//! Text field that accepts IME composition (Korean input), single-line or multi-line.

use std::ops::Range;

use gpui::{
    AnyElement, App, Bounds, Context, ElementInputHandler, EntityInputHandler, EventEmitter,
    FocusHandle, Focusable, HighlightStyle, IntoElement, KeyDownEvent, MouseButton, MouseDownEvent,
    Pixels, Render, SharedString, StyledText, UTF16Selection, UnderlineStyle, Window, canvas, div,
    prelude::*, px, rgb,
};

use crate::theme;

/// Editable text with a cursor that always sits on a char boundary.
///
/// The whole text may be selected; the next insert replaces it and the next delete clears it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FieldText {
    text: String,
    cursor: usize,
    all_selected: bool,
}

impl FieldText {
    /// Creates a field holding `text` with the cursor at the end and nothing selected.
    #[must_use]
    pub fn new(text: &str) -> Self {
        Self {
            text: text.to_owned(),
            cursor: text.len(),
            all_selected: false,
        }
    }

    /// Selects the whole text, if there is any, and puts the cursor at the end.
    pub fn select_all(&mut self) {
        self.all_selected = !self.text.is_empty();
        self.cursor = self.text.len();
    }

    /// Whether the whole text is selected.
    #[must_use]
    pub fn all_selected(&self) -> bool {
        self.all_selected
    }

    /// Deletes the selected text; returns whether there was a selection.
    pub fn delete_selection(&mut self) -> bool {
        if !self.all_selected {
            return false;
        }
        self.all_selected = false;
        self.text.clear();
        self.cursor = 0;
        true
    }

    /// Deletes the selection, else everything before the cursor.
    pub fn delete_to_start(&mut self) {
        if !self.delete_selection() {
            self.text.replace_range(..self.cursor, "");
            self.cursor = 0;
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

    /// Inserts `text` at the cursor, in place of the selection, and moves the cursor after it.
    pub fn insert(&mut self, text: &str) {
        let _: bool = self.delete_selection();
        self.text.insert_str(self.cursor, text);
        self.cursor += text.len();
    }

    /// Deletes the selection, else the char before the cursor, if any.
    pub fn backspace(&mut self) {
        if self.delete_selection() {
            return;
        }
        let Some(ch) = self.before().chars().next_back() else {
            return;
        };
        self.cursor -= ch.len_utf8();
        self.text
            .replace_range(self.cursor..self.cursor + ch.len_utf8(), "");
    }

    /// Moves the cursor one char left, or to the start of the selection, ending it.
    pub fn left(&mut self) {
        if std::mem::take(&mut self.all_selected) {
            self.cursor = 0;
        } else if let Some(ch) = self.before().chars().next_back() {
            self.cursor -= ch.len_utf8();
        }
    }

    /// Moves the cursor one char right, or to the end of the selection, ending it.
    pub fn right(&mut self) {
        if std::mem::take(&mut self.all_selected) {
            self.cursor = self.text.len();
        } else if let Some(ch) = self.after().chars().next() {
            self.cursor += ch.len_utf8();
        }
    }

    /// Moves the cursor to the start.
    pub fn home(&mut self) {
        self.all_selected = false;
        self.cursor = 0;
    }

    /// Moves the cursor to the end.
    pub fn end(&mut self) {
        self.all_selected = false;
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

/// Caret drawn inside multi-line text.
const CARET: &str = "▏";

/// gpui text input that takes IME composition like the terminal view.
///
/// A field is single-line unless made multi-line with [`TextField::multiline`],
/// where Shift+Enter breaks the line and Enter still submits.
pub struct TextField {
    field: FieldText,
    marked: Option<String>,
    multiline: bool,
    /// Hint drawn while the field is empty.
    placeholder: String,
    focus: FocusHandle,
}

impl EventEmitter<FieldEvent> for TextField {}

impl Focusable for TextField {
    fn focus_handle(&self, _cx: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl TextField {
    /// Creates a field holding `initial`, all of it selected so typing replaces it.
    pub fn new(initial: &str, cx: &mut Context<'_, Self>) -> Self {
        let mut field = FieldText::new(initial);
        field.select_all();
        Self {
            field,
            marked: None,
            multiline: false,
            placeholder: String::new(),
            focus: cx.focus_handle(),
        }
    }

    /// Shows `placeholder` in dim text while the field is empty.
    #[must_use]
    pub fn with_placeholder(mut self, placeholder: String) -> Self {
        self.placeholder = placeholder;
        self
    }

    /// Lets the field hold line breaks: Shift+Enter inserts one and the text wraps.
    #[must_use]
    pub const fn multiline(mut self) -> Self {
        self.multiline = true;
        self
    }

    /// Replaces the text, leaving the cursor at its end.
    pub fn set_text(&mut self, text: &str, cx: &mut Context<'_, Self>) {
        self.field = FieldText::new(text);
        self.marked = None;
        cx.notify();
    }

    /// The committed text (excludes text still being composed).
    #[must_use]
    pub fn text(&self) -> &str {
        self.field.text()
    }

    /// Whether the IME is composing text, which owns Enter and Escape until it commits.
    #[must_use]
    pub const fn is_composing(&self) -> bool {
        self.marked.is_some()
    }

    /// Selects the whole text so the next typing replaces it.
    pub fn select_all(&mut self, cx: &mut Context<'_, Self>) {
        self.field.select_all();
        cx.notify();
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
        // Command on macOS, Control elsewhere.
        let secondary = event.keystroke.modifiers.secondary(cx);
        match key {
            "a" if secondary => self.field.select_all(),
            "backspace" if secondary => self.field.delete_to_start(),
            "v" if secondary => self.paste(cx),
            "enter" if self.multiline && event.keystroke.modifiers.shift => self.field.insert("\n"),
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

    fn paste(&mut self, cx: &App) {
        if let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) {
            self.field.insert(&clean(&text, self.multiline));
        }
    }

    /// Draws the text as one wrapping run with the caret and composition marked in it.
    fn multiline_text(&self, focused: bool) -> AnyElement {
        let marked = self.marked.as_deref().unwrap_or_default();
        if self.field.text().is_empty() && marked.is_empty() {
            let hint = format!("{}{}", if focused { CARET } else { "" }, self.placeholder);
            return div()
                .text_color(rgb(theme::MUTED))
                .child(hint)
                .into_any_element();
        }
        let before = self.field.before();
        let mut text = String::with_capacity(self.field.text().len() + marked.len() + CARET.len());
        text.push_str(before);
        text.push_str(marked);
        let caret = text.len();
        if focused {
            text.push_str(CARET);
        }
        text.push_str(self.field.after());
        let mut highlights = Vec::with_capacity(2);
        if !marked.is_empty() {
            let underline = HighlightStyle {
                underline: Some(UnderlineStyle {
                    thickness: px(1.0),
                    color: None,
                    wavy: false,
                }),
                ..HighlightStyle::default()
            };
            highlights.push((before.len()..caret, underline));
        }
        if focused && self.field.all_selected() {
            let selected = HighlightStyle {
                background_color: Some(rgb(theme::SELECTION).into()),
                ..HighlightStyle::default()
            };
            highlights.push((0..text.len(), selected));
        }
        StyledText::new(SharedString::from(text))
            .with_highlights(highlights)
            .into_any_element()
    }
}

/// Prepares pasted or committed text: line breaks become `\n` in a multi-line field
/// and other control characters are dropped.
fn clean(text: &str, multiline: bool) -> String {
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    text.chars()
        .filter(|&ch| !ch.is_control() || (multiline && ch == '\n'))
        .collect()
}

impl Render for TextField {
    fn render(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        if self.multiline {
            return self.render_multiline(window, cx).into_any_element();
        }
        let view = cx.entity();
        let focus = self.focus.clone();
        let focused = focus.is_focused(window);
        let text_color = rgb(theme::TEXT);
        let marked = self.marked.clone().unwrap_or_default();
        let caret = focused.then(|| {
            div()
                .w(px(1.0))
                .h(px(14.0))
                .bg(text_color)
                .into_any_element()
        });
        let mut content: Vec<AnyElement> = Vec::with_capacity(4);
        if self.field.text().is_empty() && marked.is_empty() {
            content.extend(caret);
            let hint = div()
                .text_color(rgb(theme::MUTED))
                .child(self.placeholder.clone());
            content.push(hint.into_any_element());
        } else if focused && self.field.all_selected() {
            let selected = div()
                .bg(rgb(theme::SELECTION))
                .child(self.field.text().to_owned());
            content.push(selected.into_any_element());
        } else {
            content.push(self.field.before().to_owned().into_any_element());
            content.push(div().underline().child(marked).into_any_element());
            content.extend(caret);
            content.push(self.field.after().to_owned().into_any_element());
        }
        div()
            .flex()
            .flex_row()
            .items_center()
            .h(px(24.0))
            .px_2()
            .overflow_hidden()
            .whitespace_nowrap()
            .border_1()
            .border_color(rgb(theme::MUTED))
            .text_color(text_color)
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key_down))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _: &MouseDownEvent, window, cx| this.focus(window, cx)),
            )
            .children(content)
            .child(
                canvas(
                    |_, _, _| {},
                    move |bounds, (), window, cx| {
                        window.handle_input(&focus, ElementInputHandler::new(bounds, view), cx);
                    },
                )
                .size_0(),
            )
            .into_any_element()
    }
}

impl TextField {
    fn render_multiline(&self, window: &Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let view = cx.entity();
        let focus = self.focus.clone();
        let focused = focus.is_focused(window);
        div()
            .id("text-field-multiline")
            .px_2()
            .py_1()
            .min_h(px(24.0))
            .max_h(px(160.0))
            .overflow_y_scroll()
            .border_1()
            .border_color(rgb(theme::MUTED))
            .text_color(rgb(theme::TEXT))
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key_down))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _: &MouseDownEvent, window, cx| this.focus(window, cx)),
            )
            .child(self.multiline_text(focused))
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
        self.field.insert(&clean(text, self.multiline));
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
        // Composition replaces the selection as soon as it starts, like typed text.
        if !text.is_empty() {
            let _: bool = self.field.delete_selection();
        }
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
    use super::{FieldText, clean};

    #[test]
    fn clean_keeps_line_breaks_only_when_multiline() {
        assert_eq!(clean("a\r\nb\rc\td", true), "a\nb\ncd");
        assert_eq!(clean("a\r\nb\rc\td", false), "abcd");
    }

    /// A field as the rename opens it: the initial text all selected.
    fn opened(text: &str) -> FieldText {
        let mut field = FieldText::new(text);
        field.select_all();
        assert!(field.all_selected());
        field
    }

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

    #[test]
    fn initial_text_is_replaced_by_first_insert() {
        let mut field = opened("터미널");
        field.insert("빌");
        assert_eq!(field.text(), "빌");
        field.insert("드");
        assert_eq!(field.text(), "빌드");
    }

    #[test]
    fn backspace_on_initial_text_clears_it() {
        let mut field = opened("터미널");
        field.backspace();
        assert_eq!(field.text(), "");
        assert_eq!(field.cursor(), 0);
    }

    #[test]
    fn arrows_end_the_selection() {
        let mut field = opened("ab");
        field.left();
        field.insert("x");
        assert_eq!(field.text(), "xab");
        let mut field = opened("ab");
        field.right();
        field.insert("x");
        assert_eq!(field.text(), "abx");
        let mut field = opened("ab");
        field.end();
        field.backspace();
        assert_eq!(field.text(), "a");
    }

    #[test]
    fn select_all_then_typing_replaces_everything() {
        let mut field = FieldText::new("빌드");
        field.left();
        field.select_all();
        assert_eq!(field.cursor(), "빌드".len());
        field.insert("x");
        assert_eq!(field.text(), "x");
        assert!(!field.all_selected());
        let mut empty = FieldText::default();
        empty.select_all();
        assert!(!empty.all_selected());
    }

    #[test]
    fn delete_to_start_keeps_text_after_cursor() {
        let mut field = FieldText::new("a안b");
        field.left();
        field.delete_to_start();
        assert_eq!(field.text(), "b");
        assert_eq!(field.cursor(), 0);
        let mut field = opened("a안b");
        field.delete_to_start();
        assert_eq!(field.text(), "");
    }
}
