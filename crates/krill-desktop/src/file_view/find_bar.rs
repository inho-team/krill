//! The find bar of the [`FileView`] and jumps to a place in the file.
//!
//! The bar searches the buffer in memory. Matches are worked out again only when
//! the query, the case option, or the text revision changed, and each drawn line
//! looks up its own matches, so only the lines on screen are colored.

use gpui::{
    AnyElement, Context, Entity, KeyDownEvent, ScrollStrategy, SharedString, Subscription, Window,
    div, prelude::*, rgb,
};

use super::find::{Found, Jump, Matches};
use super::{FileView, State};
use crate::text;
use crate::text_field::{FieldEvent, TextField};
use crate::theme;

/// Longest selection, in bytes, that fills in the find field.
const MAX_PREFILL: usize = 200;
/// Frames that may pass before the list has a size to scroll sideways in.
pub(super) const REVEAL_TRIES: u8 = 2;

/// The open find bar.
pub(super) struct FindBar {
    field: Entity<TextField>,
    case: bool,
    matches: Matches,
    /// Field events and edits; dropping them with the bar ends them.
    _subscriptions: [Subscription; 2],
}

impl FindBar {
    /// The matches to color on the lines drawn.
    pub(super) const fn matches(&self) -> &Matches {
        &self.matches
    }
}

impl FileView {
    /// The selected text, when it is short and on one line, to search for.
    #[must_use]
    pub fn selected_query(&self) -> Option<String> {
        let State::Ready(doc) = &self.state else {
            return None;
        };
        doc.editing
            .selected_text()
            .filter(|text| text.len() <= MAX_PREFILL && !text.contains('\n'))
    }

    /// Opens the find bar, or focuses it again, filled with the selection if there is one.
    pub(super) fn open_find(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let prefill = self.selected_query();
        if let Some(bar) = &self.find {
            let field = bar.field.clone();
            field.update(cx, |field, cx| {
                refill(field, prefill.as_deref(), window, cx);
            });
            return;
        }
        let field = cx.new(|cx| {
            TextField::new(prefill.as_deref().unwrap_or_default(), cx)
                .with_placeholder(text::search::FIND_PLACEHOLDER.get().to_owned())
        });
        let events =
            cx.subscribe_in(
                &field,
                window,
                |this, _, event: &FieldEvent, window, cx| match event {
                    FieldEvent::Submit(_) => this.find_step(true, cx),
                    FieldEvent::Cancel => this.close_find(window, cx),
                },
            );
        let edits = cx.observe(&field, |this, _, cx| this.find_query_changed(cx));
        field.update(cx, |field, cx| field.focus(window, cx));
        self.find = Some(FindBar {
            field,
            case: false,
            matches: Matches::default(),
            _subscriptions: [events, edits],
        });
        self.find_query_changed(cx);
    }

    /// Closes the find bar and gives the keys back to the editor.
    pub(super) fn close_find(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.find.take().is_some() {
            self.focus.focus(window, cx);
            cx.notify();
        }
    }

    /// Whether the find bar is open.
    pub(super) const fn finding(&self) -> bool {
        self.find.is_some()
    }

    /// Searches again when the matches no longer fit the query, case, or text.
    ///
    /// Returns whether the matches changed.
    pub(super) fn refresh_find(&mut self, cx: &Context<'_, Self>) -> bool {
        let (Some(bar), State::Ready(doc)) = (self.find.as_mut(), &self.state) else {
            return false;
        };
        let field = bar.field.read(cx);
        if bar.matches.answers(field.text(), bar.case, doc.revision) {
            return false;
        }
        bar.matches = Matches::search(doc.editing.buffer(), field.text(), bar.case, doc.revision);
        true
    }

    /// Follows a new query: the first match at or after the selection is selected.
    fn find_query_changed(&mut self, cx: &mut Context<'_, Self>) {
        let query_changed = match &self.find {
            Some(bar) => bar.matches.query() != bar.field.read(cx).text(),
            None => return,
        };
        if !self.refresh_find(cx) {
            return;
        }
        if query_changed {
            self.select_match(|matches, start, _| matches.at_or_after(start), cx);
        }
        cx.notify();
    }

    /// Selects the next or the previous match, wrapping at the ends.
    pub(super) fn find_step(&mut self, forward: bool, cx: &mut Context<'_, Self>) {
        let _changed = self.refresh_find(cx);
        self.select_match(|matches, start, end| matches.step(start, end, forward), cx);
        cx.notify();
    }

    /// Selects the match `pick` chooses from the current selection and scrolls to it.
    fn select_match(
        &mut self,
        pick: impl FnOnce(&Matches, super::buffer::Pos, super::buffer::Pos) -> Option<usize>,
        cx: &mut Context<'_, Self>,
    ) {
        let (Some(bar), State::Ready(doc)) = (&self.find, &mut self.state) else {
            return;
        };
        let (start, end) = doc.editing.selection().range();
        let Some(found) = pick(&bar.matches, start, end).and_then(|index| bar.matches.get(index))
        else {
            return;
        };
        self.show_found(found, cx);
    }

    /// Selects `found` and scrolls it into view.
    fn show_found(&mut self, found: Found, cx: &mut Context<'_, Self>) {
        let State::Ready(doc) = &mut self.state else {
            return;
        };
        doc.editing.select(found.start_pos(), found.end_pos());
        self.scroll
            .scroll_to_item(found.line, ScrollStrategy::Center);
        self.reveal_x = REVEAL_TRIES;
        cx.notify();
    }

    /// Shows `jump` once the document is loaded: scrolls to its line and selects its range.
    pub fn jump(&mut self, jump: Jump, cx: &mut Context<'_, Self>) {
        match &self.state {
            State::Ready(doc) => {
                let (start, end) = jump.range(doc.editing.buffer());
                self.show_found(
                    Found {
                        line: start.line,
                        start: start.col,
                        end: if end.line == start.line {
                            end.col
                        } else {
                            start.col
                        },
                    },
                    cx,
                );
            }
            State::Loading { .. } => self.pending_jump = Some(jump),
            State::Failed(_) => {}
        }
    }

    fn toggle_case(&mut self, cx: &mut Context<'_, Self>) {
        if let Some(bar) = self.find.as_mut() {
            bar.case = !bar.case;
        }
        if self.refresh_find(cx) {
            self.select_match(|matches, start, _| matches.at_or_after(start), cx);
        }
        cx.notify();
    }

    /// Enter goes to the next match and Shift+Enter to the previous, unless the IME composes.
    fn find_key(&mut self, event: &KeyDownEvent, _: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(bar) = &self.find else {
            return;
        };
        if bar.field.read(cx).is_composing() {
            return;
        }
        let keystroke = &event.keystroke;
        let secondary = keystroke.modifiers.secondary(cx);
        let forward = !keystroke.modifiers.shift;
        let step = match keystroke.key.as_str() {
            "enter" => true,
            "g" => secondary,
            _ => false,
        };
        if step {
            cx.stop_propagation();
            self.find_step(forward, cx);
        }
    }

    /// Draws the find bar under the header: field, case option, count, and arrows.
    pub(super) fn render_find(&self, cx: &mut Context<'_, Self>) -> Option<AnyElement> {
        let bar = self.find.as_ref()?;
        let matches = &bar.matches;
        let count = if matches.query().is_empty() {
            String::new()
        } else if matches.len() == 0 {
            text::search::FIND_NONE.get().to_owned()
        } else {
            let current = match &self.state {
                State::Ready(doc) => {
                    let (start, end) = doc.editing.selection().range();
                    matches.index_of(start, end)
                }
                State::Loading { .. } | State::Failed(_) => None,
            };
            text::search::find_count(current, matches.len(), matches.capped())
        };
        let case_color = if bar.case { theme::TEXT } else { theme::MUTED2 };
        Some(
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap_1()
                .px_3()
                .py_1()
                .border_b_1()
                .border_color(rgb(theme::LINE))
                .text_xs()
                .capture_key_down(cx.listener(Self::find_key))
                .child(div().w(gpui::px(260.0)).child(bar.field.clone()))
                .child(
                    bar_button("find-case", "Aa", case_color)
                        .when(bar.case, |button| button.bg(rgb(theme::ACTIVE)))
                        .on_click(cx.listener(|this, _, _, cx| this.toggle_case(cx))),
                )
                .child(
                    div()
                        .min_w(gpui::px(64.0))
                        .text_color(rgb(theme::MUTED))
                        .child(SharedString::from(count)),
                )
                .child(
                    bar_button("find-previous", "↑", theme::TEXT3)
                        .on_click(cx.listener(|this, _, _, cx| this.find_step(false, cx))),
                )
                .child(
                    bar_button("find-next", "↓", theme::TEXT3)
                        .on_click(cx.listener(|this, _, _, cx| this.find_step(true, cx))),
                )
                .child(div().flex_1())
                .child(
                    bar_button("find-close", "×", theme::MUTED)
                        .on_click(cx.listener(|this, _, window, cx| this.close_find(window, cx))),
                )
                .into_any_element(),
        )
    }
}

/// Puts `prefill`, if any, in the find field, selects it all, and focuses it.
pub(crate) fn refill(
    field: &mut TextField,
    prefill: Option<&str>,
    window: &mut Window,
    cx: &mut Context<'_, TextField>,
) {
    if let Some(text) = prefill {
        field.set_text(text, cx);
    }
    field.select_all(cx);
    field.focus(window, cx);
}

fn bar_button(id: &'static str, label: &'static str, color: u32) -> gpui::Stateful<gpui::Div> {
    div()
        .id(id)
        .flex_none()
        .px_1p5()
        .rounded_sm()
        .cursor_pointer()
        .text_color(rgb(color))
        .hover(|button| button.bg(rgb(theme::HOVER)))
        .child(label)
}
