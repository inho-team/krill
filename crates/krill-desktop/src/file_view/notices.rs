//! The notice lines under the editor header: disk state, drafts, lease holder, and sync news.
//!
//! A line that needs a decision carries its buttons; nothing here asks for a frame
//! on its own, the lines change only with the sync state.

use gpui::{AnyElement, ClickEvent, Context, ElementId, Window, div, prelude::*, rgb};
use krill_protocol::editor::{DocDiskStatus, Holder};

use super::sync::{Blocked, Disk, Notice};
use super::{Doc, FileView};
use crate::text;
use crate::theme;

/// What a notice button does.
pub(super) type OnClick = fn(&mut FileView, &ClickEvent, &mut Window, &mut Context<'_, FileView>);

/// Builds the notice lines for `doc`, most pressing first.
pub(super) fn render(doc: &Doc, cx: &mut Context<'_, FileView>) -> Vec<AnyElement> {
    let mut notices = Vec::with_capacity(3);
    notices.extend(doc.sync.disk_status().map(|status| {
        let words = match status {
            DocDiskStatus::Binary => text::editor::DISK_BINARY.get().to_owned(),
            DocDiskStatus::TooLarge { size_bytes, .. } => text::editor::disk_too_large(size_bytes),
        };
        line(words, false, Vec::new())
    }));
    notices.extend(disk_line(doc, cx));
    match doc.sync.blocked() {
        Some(Blocked::Elsewhere(holder)) => notices.push(elsewhere(&holder, cx)),
        Some(Blocked::Broken(reason)) => {
            notices.push(line(text::editor::reload_failed(reason), true, Vec::new()));
        }
        Some(Blocked::Busy) => {
            notices.push(line(
                text::editor::RELOADING.get().to_owned(),
                false,
                Vec::new(),
            ));
        }
        Some(Blocked::ReadOnly) | None => {}
    }
    let news = doc.sync.notice().map(|notice| match notice {
        Notice::Reloaded => text::editor::RELOADED.get().to_owned(),
        Notice::LeaseLost => text::editor::LEASE_LOST.get().to_owned(),
        Notice::Rejected(reason) => text::editor::edit_rejected(reason),
        Notice::RevertFailed(reason) => text::editor::revert_failed(reason),
    });
    notices.extend(news.map(|words| line(words, false, Vec::new())));
    notices
}

/// The line about the file on disk or a restored draft, with what can be done about it.
fn disk_line(doc: &Doc, cx: &mut Context<'_, FileView>) -> Option<AnyElement> {
    let can = doc.sync.can_resolve();
    let revert: OnClick = |this, _, _, cx| this.revert(cx);
    let overwrite: OnClick = |this, _, _, cx| this.overwrite(cx);
    let save: OnClick = |this, _, _, cx| this.save(cx);
    let (words, actions) = match doc.sync.disk() {
        Disk::Changed => (
            text::editor::DISK_CHANGED.get(),
            vec![
                ("revert", text::editor::USE_DISK.get(), revert),
                ("overwrite", text::editor::OVERWRITE.get(), overwrite),
            ],
        ),
        Disk::Deleted => (
            text::editor::DISK_DELETED.get(),
            vec![("recreate", text::editor::SAVE_AGAIN.get(), save)],
        ),
        Disk::InSync if doc.sync.restored() => (
            text::editor::DRAFT_RESTORED.get(),
            vec![
                ("save-draft", text::editor::SAVE.get(), save),
                ("discard-draft", text::editor::DISCARD_DRAFT.get(), revert),
            ],
        ),
        Disk::InSync => return None,
    };
    let buttons = if can {
        actions
            .into_iter()
            .map(|(id, label, on_click)| button(id, label, on_click, cx))
            .collect()
    } else {
        Vec::new()
    };
    Some(line(words.to_owned(), false, buttons))
}

/// The line that names who edits the file and offers to take editing over.
fn elsewhere(holder: &Holder, cx: &mut Context<'_, FileView>) -> AnyElement {
    let device = if holder.device == "local" {
        text::editor::THIS_COMPUTER.get().to_owned()
    } else {
        holder.device.clone()
    };
    let take: OnClick = |this, _, _, cx| this.take_over(cx);
    line(
        text::editor::editing_elsewhere(&device),
        false,
        vec![button("take-over", text::editor::TAKE_OVER.get(), take, cx)],
    )
}

pub(super) fn button(
    id: &'static str,
    label: &'static str,
    on_click: OnClick,
    cx: &mut Context<'_, FileView>,
) -> AnyElement {
    div()
        .id(ElementId::Name(id.into()))
        .flex_none()
        .px_2()
        .rounded_sm()
        .bg(rgb(theme::LINE2))
        .text_color(rgb(theme::TEXT))
        .cursor_pointer()
        .child(label)
        .on_click(cx.listener(move |this, event, window, cx| {
            on_click(this, event, window, cx);
            // Clicking the button took focus from the text; typing goes on there.
            this.focus(window, cx);
        }))
        .into_any_element()
}

/// One amber line (red for errors) with its words and buttons.
pub(super) fn line(words: String, error: bool, buttons: Vec<AnyElement>) -> AnyElement {
    let (background, color) = if error {
        (theme::RED_BG, theme::RED_TEXT)
    } else {
        (theme::TAG_AMBER, theme::AMBER)
    };
    div()
        .flex()
        .items_center()
        .gap_2()
        .px_3()
        .py_1()
        .text_xs()
        .bg(rgb(background))
        .text_color(rgb(color))
        .child(div().flex_1().min_w_0().child(words))
        .children(buttons)
        .into_any_element()
}
