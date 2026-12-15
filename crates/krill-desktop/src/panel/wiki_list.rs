//! Drawing of the panel's Wiki tab.

use std::ops::Range;

use gpui::{AnyElement, Context, IntoElement, div, prelude::*, px, rgb, uniform_list};

use super::view::{button, hint};
use super::wiki::{AddForm, Listing, WikiTab};
use super::{Panel, PanelEvent};
use crate::text;
use crate::theme;
use crate::wiki::{AddKind, Row};

/// Height of one list line: the title and the detail under it.
const ROW_HEIGHT: f32 = 40.0;

impl Panel {
    /// Draws the Wiki tab: the head, the search field, the add form, and the list.
    pub(super) fn render_wiki(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let Some(tab) = &self.wiki else {
            return hint(text::wiki::LOADING.get());
        };
        let head = div()
            .flex()
            .flex_none()
            .items_center()
            .gap_1()
            .px_2()
            .py_1()
            .child(div().flex_1().min_w_0().child(tab.field.clone()))
            .child(
                button("wiki-add", text::wiki::ADD.get(), theme::BLUE)
                    .on_click(cx.listener(|this, _, window, cx| this.open_wiki_form(window, cx))),
            )
            .child(
                button("wiki-refresh", "↻", theme::MUTED)
                    .on_click(cx.listener(|this, _, _, cx| this.refresh_wiki(cx))),
            );
        let count = match tab.shown() {
            Listing::Ready(rows) => rows.rows.len(),
            _ => 0,
        };
        div()
            .flex()
            .flex_col()
            .size_full()
            .min_h_0()
            .child(head)
            .children(self.render_notice())
            .children(tab.form.as_ref().map(|form| render_form(form, cx)))
            .children(tab.pending.map(|id| pending_line(id, cx)))
            .children(status(tab))
            .child(
                uniform_list(
                    "wiki-rows",
                    count,
                    cx.processor(|this, range: Range<usize>, _window, cx| {
                        this.wiki_rows(range, cx)
                    }),
                )
                .track_scroll(&tab.scroll)
                .flex_1()
                .min_h_0(),
            )
            .into_any_element()
    }

    /// Draws list lines `range`.
    fn wiki_rows(&self, range: Range<usize>, cx: &mut Context<'_, Self>) -> Vec<AnyElement> {
        let Some(Listing::Ready(rows)) = self.wiki.as_ref().map(WikiTab::shown) else {
            return Vec::new();
        };
        let first = range.start;
        rows.rows
            .get(range)
            .unwrap_or_default()
            .iter()
            .enumerate()
            .map(|(offset, row)| render_row(first + offset, row, cx))
            .collect()
    }
}

/// The loading, empty, failure, and cap lines above the list.
fn status(tab: &WikiTab) -> Option<AnyElement> {
    let searching = !tab.query.is_empty();
    match tab.shown() {
        Listing::Idle | Listing::Loading => {
            let words = if searching {
                text::wiki::SEARCHING
            } else {
                text::wiki::LOADING
            };
            Some(line(words.get().to_owned(), theme::MUTED))
        }
        Listing::Failed(reason) if searching => Some(line(reason.clone(), theme::RED_TEXT)),
        Listing::Failed(reason) => Some(line(text::wiki::list_failed(reason), theme::RED_TEXT)),
        Listing::Ready(rows) if rows.rows.is_empty() => {
            let words = if searching {
                text::wiki::NO_HITS
            } else {
                text::wiki::NO_PAGES
            };
            Some(line(words.get().to_owned(), theme::MUTED))
        }
        Listing::Ready(rows) if rows.more > 0 => {
            Some(line(text::wiki::more(rows.more), theme::MUTED))
        }
        Listing::Ready(_) => None,
    }
}

/// The line about a batch waiting for review; pressing it opens the batch in the Inbox.
fn pending_line(id: i64, cx: &mut Context<'_, Panel>) -> AnyElement {
    div()
        .id("wiki-pending-batch")
        .px_3()
        .py_0p5()
        .text_xs()
        .text_color(rgb(theme::AMBER))
        .cursor_pointer()
        .hover(|line| line.bg(rgb(theme::HOVER)))
        .child(format!(
            "{} · {}",
            text::wiki::pending_batch(id),
            text::wiki::REVIEW_BATCH.get()
        ))
        .on_click(cx.listener(move |_, _, _, cx| cx.emit(PanelEvent::ReviewBatch(id))))
        .into_any_element()
}

fn line(words: String, color: u32) -> AnyElement {
    div()
        .px_3()
        .py_0p5()
        .text_xs()
        .text_color(rgb(color))
        .child(words)
        .into_any_element()
}

fn render_row(index: usize, row: &Row, cx: &mut Context<'_, Panel>) -> AnyElement {
    div()
        .id(("wiki-row", index))
        .w_full()
        .flex()
        .flex_col()
        .justify_center()
        .h(px(ROW_HEIGHT))
        .px_3()
        .cursor_pointer()
        .hover(|item| item.bg(rgb(theme::HOVER)))
        .child(
            div()
                .truncate()
                .text_color(rgb(theme::TEXT2))
                .child(row.title.clone()),
        )
        .child(
            div()
                .truncate()
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .child(row.detail.clone()),
        )
        .on_click(cx.listener(move |this, _, _, cx| this.open_wiki_row(index, cx)))
        .into_any_element()
}

fn render_form(form: &AddForm, cx: &mut Context<'_, Panel>) -> AnyElement {
    let choice = |id: &'static str, label: &'static str, kind: AddKind| {
        let on = form.kind == kind;
        button(id, label, if on { theme::TEXT } else { theme::MUTED })
            .when(on, |button| button.bg(rgb(theme::ACTIVE)))
            .on_click(cx.listener(move |this, _, window, cx| this.set_wiki_kind(kind, window, cx)))
    };
    let content = match form.kind {
        AddKind::Memo => form.memo.clone(),
        AddKind::Link => form.url.clone(),
    };
    let label = if form.sending {
        text::wiki::ADDING.get()
    } else {
        text::wiki::ADD.get()
    };
    div()
        .mx_3()
        .my_1()
        .p_2()
        .flex()
        .flex_col()
        .gap_1()
        .rounded_md()
        .border_1()
        .border_color(rgb(theme::LINE2))
        .bg(rgb(theme::SURFACE))
        .child(
            div()
                .flex()
                .items_center()
                .gap_1()
                .child(
                    div()
                        .flex_1()
                        .text_xs()
                        .text_color(rgb(theme::MUTED))
                        .child(text::wiki::ADD_TITLE.get()),
                )
                .child(choice(
                    "wiki-kind-memo",
                    text::wiki::MEMO.get(),
                    AddKind::Memo,
                ))
                .child(choice(
                    "wiki-kind-link",
                    text::wiki::LINK.get(),
                    AddKind::Link,
                )),
        )
        .child(form.name.clone())
        .child(content)
        .children(form.error.as_ref().map(|error| {
            div()
                .text_xs()
                .text_color(rgb(theme::RED_TEXT))
                .child(error.clone())
        }))
        .child(
            div()
                .flex()
                .gap_1()
                .child(
                    button("wiki-add-send", label, theme::BLUE)
                        .on_click(cx.listener(|this, _, _, cx| this.send_wiki_form(cx))),
                )
                .child(
                    button("wiki-add-cancel", text::panel::CANCEL.get(), theme::MUTED)
                        .on_click(cx.listener(|this, _, _, cx| this.close_wiki_form(cx))),
                ),
        )
        .into_any_element()
}
