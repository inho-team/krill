//! Sidebar listing the daemon's terminals.

use gpui::{Context, IntoElement, SharedString, div, prelude::*, px, rgb};
use krill_protocol::api::TermId;

use crate::daemon::TermEntry;
use crate::workspace::Workspace;

/// Sidebar width in pixels.
pub const WIDTH: f32 = 220.0;

/// Sidebar and title bar background.
pub const BACKGROUND: u32 = 0x0018_181b;
/// Dim text on the sidebar background.
pub const MUTED: u32 = 0x0080_8088;

const RUNNING: u32 = 0x0098_c379;
const EXITED: u32 = 0x005c_6370;

/// Whether a refreshed list differs from the one on screen.
#[must_use]
pub fn changed(old: &[TermEntry], new: &[TermEntry]) -> bool {
    old != new
}

/// Draws the terminal list with a button for a new terminal.
pub fn render(
    entries: &[TermEntry],
    selected: Option<TermId>,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    div()
        .flex()
        .flex_col()
        .w(px(WIDTH))
        .h_full()
        .flex_none()
        .bg(rgb(BACKGROUND))
        .text_sm()
        .p_2()
        .gap_1()
        .child(
            div()
                .id("new-terminal")
                .px_2()
                .py_1()
                .rounded_md()
                .bg(rgb(0x002a_2c33))
                .hover(|style| style.bg(rgb(0x0034_3740)))
                .cursor_pointer()
                .child("+ 새 터미널")
                .on_click(cx.listener(|this, _, window, cx| this.new_terminal(window, cx))),
        )
        .children(
            entries
                .iter()
                .map(|entry| item(entry, selected == Some(entry.id), cx)),
        )
}

fn item(
    entry: &TermEntry,
    selected: bool,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    let id = entry.id;
    let dot = if entry.running { RUNNING } else { EXITED };
    div()
        .id(SharedString::from(format!("terminal-{id}")))
        .flex()
        .items_center()
        .gap_2()
        .px_2()
        .py_1()
        .rounded_md()
        .when(selected, |item| item.bg(rgb(0x002c_313c)))
        .hover(|style| style.bg(rgb(0x0026_2a31)))
        .cursor_pointer()
        .child(div().size(px(7.0)).rounded_full().bg(rgb(dot)))
        .child(SharedString::from(entry.title.clone()))
        .on_click(cx.listener(move |this, _, window, cx| this.select(id, window, cx)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: TermId, running: bool) -> TermEntry {
        TermEntry {
            id,
            title: format!("터미널 {id}"),
            running,
        }
    }

    #[test]
    fn same_list_is_unchanged() {
        assert!(!changed(&[entry(1, true)], &[entry(1, true)]));
    }

    #[test]
    fn state_or_membership_change_is_changed() {
        assert!(changed(&[entry(1, true)], &[entry(1, false)]));
        assert!(changed(
            &[entry(1, true)],
            &[entry(1, true), entry(2, true)]
        ));
        assert!(changed(&[entry(1, true)], &[]));
    }
}
