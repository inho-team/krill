//! Drawing of the Inbox list: the head with its toggles and the item lines.

use std::ops::Range;

use gpui::{AnyElement, Context, IntoElement, div, prelude::*, px, rgb, uniform_list};

use super::{InboxView, LIST_WIDTH, age};
use crate::inbox::Item;
use crate::{text, theme};

/// Height of one list line: the title and the line under it.
const ROW_HEIGHT: f32 = 44.0;

impl InboxView {
    /// Draws the list column.
    pub(super) fn render_list(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let count = self
            .list
            .listed
            .as_ref()
            .map_or(0, |listed| listed.items.len());
        div()
            .flex()
            .flex_col()
            .flex_none()
            .w(px(LIST_WIDTH))
            .h_full()
            .bg(rgb(theme::PANEL))
            .border_r_1()
            .border_color(rgb(theme::LINE))
            .child(self.render_list_head(cx))
            .children(self.list_status())
            .child(
                uniform_list(
                    "inbox-rows",
                    count,
                    cx.processor(|this, range: Range<usize>, _window, cx| this.rows(range, cx)),
                )
                .track_scroll(&self.scroll)
                .flex_1()
                .min_h_0(),
            )
            .into_any_element()
    }

    fn render_list_head(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let toggle = if self.show_done {
            text::inbox::HIDE_DONE.get()
        } else {
            text::inbox::SHOW_DONE.get()
        };
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap_1()
            .h(px(36.0))
            .px_3()
            .border_b_1()
            .border_color(rgb(theme::LINE))
            .child(
                div()
                    .flex_1()
                    .text_sm()
                    .font_weight(gpui::FontWeight::SEMIBOLD)
                    .text_color(rgb(theme::TEXT))
                    .child(text::inbox::TITLE.get()),
            )
            .child(
                head_button("inbox-show-done", toggle)
                    .on_click(cx.listener(|this, _, _, cx| this.toggle_done(cx))),
            )
            .child(
                head_button("inbox-refresh", format!("↻ {}", text::inbox::REFRESH.get()))
                    .on_click(cx.listener(|this, _, _, cx| this.reload_list(cx))),
            )
            .into_any_element()
    }

    /// The loading, empty, failure, and cap line above the items.
    fn list_status(&self) -> Option<AnyElement> {
        let (words, color) = match (&self.list.listed, &self.list.error) {
            (_, Some(reason)) => (text::inbox::list_failed(reason), theme::RED_TEXT),
            (None, None) => (text::inbox::LOADING.get().to_owned(), theme::MUTED),
            (Some(listed), None) if listed.items.is_empty() => {
                let empty = if self.show_done {
                    text::inbox::EMPTY_ALL
                } else {
                    text::inbox::EMPTY
                };
                (empty.get().to_owned(), theme::MUTED)
            }
            (Some(listed), None) if listed.more > 0 => {
                (text::inbox::more(listed.more), theme::MUTED)
            }
            (Some(_), None) => return None,
        };
        Some(
            div()
                .px_3()
                .py_1()
                .text_xs()
                .text_color(rgb(color))
                .child(words)
                .into_any_element(),
        )
    }

    /// Draws item lines `range`.
    fn rows(&self, range: Range<usize>, cx: &mut Context<'_, Self>) -> Vec<AnyElement> {
        let Some(listed) = &self.list.listed else {
            return Vec::new();
        };
        let selected = self.selected();
        let first = range.start;
        listed
            .items
            .get(range)
            .unwrap_or_default()
            .iter()
            .enumerate()
            .map(|(offset, item)| render_row(first + offset, item, selected == Some(item.id), cx))
            .collect()
    }
}

fn head_button(
    id: &'static str,
    label: impl Into<gpui::SharedString>,
) -> gpui::Stateful<gpui::Div> {
    div()
        .id(id)
        .flex_none()
        .px_2()
        .py_0p5()
        .rounded_md()
        .text_xs()
        .text_color(rgb(theme::MUTED))
        .cursor_pointer()
        .hover(|button| button.bg(rgb(theme::HOVER)))
        .child(label.into())
}

/// The dot before a line: red while it needs a review, dim once done.
fn status_color(item: &Item) -> u32 {
    if item.needs_review() {
        theme::RED_TEXT
    } else if item.is_done() {
        theme::MUTED3
    } else {
        theme::BLUE
    }
}

fn render_row(
    index: usize,
    item: &Item,
    selected: bool,
    cx: &mut Context<'_, InboxView>,
) -> AnyElement {
    let picked = item.clone();
    let title_color = if item.is_done() {
        theme::MUTED
    } else {
        theme::TEXT2
    };
    div()
        .id(("inbox-row", index))
        .w_full()
        .flex()
        .items_center()
        .gap_2()
        .h(px(ROW_HEIGHT))
        .px_3()
        .cursor_pointer()
        .when(selected, |row| row.bg(rgb(theme::ACTIVE)))
        .hover(|row| row.bg(rgb(theme::HOVER)))
        .child(
            div()
                .flex_none()
                .size(px(7.0))
                .rounded_full()
                .bg(rgb(status_color(item))),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(
                    div()
                        .truncate()
                        .text_sm()
                        .text_color(rgb(title_color))
                        .child(item.title.clone()),
                )
                .child(
                    div()
                        .truncate()
                        .text_xs()
                        .text_color(rgb(theme::MUTED))
                        .child(row_meta(item)),
                ),
        )
        .on_click(cx.listener(move |this, _, _, cx| this.select_item(picked.clone(), cx)))
        .into_any_element()
}

/// The line under a title: kind, bot, and age, plus a done mark.
fn row_meta(item: &Item) -> String {
    let mut parts = vec![crate::inbox::kind_label(&item.kind).to_owned()];
    if let Some(bot) = &item.bot {
        parts.push(bot.clone());
    }
    parts.push(age(item));
    if item.is_done() {
        parts.push(text::inbox::DONE_MARK.get().to_owned());
    }
    parts.join(" · ")
}
