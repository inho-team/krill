//! Sidebar listing the layout's spaces and the daemon's terminals.

use gpui::{AnyElement, Context, IntoElement, SharedString, div, prelude::*, px, rgb};
use krill_client::watch::TrackedTerm;
use krill_protocol::api::TermId;
use krill_protocol::layout::Space;

use crate::grid::color::FOREGROUND;
use crate::model;
use crate::tab_row::ChromeAction;
use crate::workspace::Workspace;

/// Sidebar width in pixels.
pub const WIDTH: f32 = 220.0;

/// Sidebar and title bar background.
pub const BACKGROUND: u32 = 0x0018_181b;
/// Dim text on the sidebar background.
pub const MUTED: u32 = 0x0080_8088;

const RUNNING: u32 = 0x0098_c379;
const EXITED: u32 = 0x005c_6370;
const SELECTED: u32 = 0x002c_313c;
const HOVER: u32 = 0x0026_2a31;
const GLYPH: u32 = 0x002a_2c33;
const BUTTON_HOVER: u32 = 0x0034_3740;

/// The space list as the sidebar shows it.
pub struct Spaces<'a> {
    /// Spaces in layout order.
    pub spaces: &'a [Space],
    /// Identifier of the selected space.
    pub selected: Option<&'a str>,
    /// Branch of the selected space, if known.
    pub branch: Option<&'a str>,
}

/// Returns the upper-cased first character of `name`, the space's glyph.
#[must_use]
pub fn glyph(name: &str) -> String {
    name.chars()
        .next()
        .map_or_else(|| " ".to_owned(), |first| first.to_uppercase().collect())
}

/// Draws the space list above the terminal list.
pub fn render(
    spaces: &Spaces<'_>,
    terms: &[TrackedTerm],
    selected: Option<TermId>,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    let rows: Vec<AnyElement> = spaces
        .spaces
        .iter()
        .enumerate()
        .map(|(index, space)| {
            let chosen = spaces.selected == Some(space.id.as_str());
            space_row(index, space, chosen, spaces.branch.filter(|_| chosen), cx)
        })
        .collect();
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
        .child(spaces_header(cx))
        .children(rows)
        .child(div().h(px(8.0)))
        .child(terminals(terms, selected, cx))
}

fn spaces_header(cx: &mut Context<'_, Workspace>) -> impl IntoElement {
    div()
        .flex()
        .items_center()
        .px_2()
        .text_xs()
        .text_color(rgb(MUTED))
        .child(div().flex_1().child("space"))
        .child(
            div()
                .id("new-space")
                .px_1()
                .rounded_sm()
                .cursor_pointer()
                .hover(|style| style.bg(rgb(BUTTON_HOVER)))
                .child("+")
                .on_click(cx.listener(|this, _, window, cx| {
                    this.chrome_action(ChromeAction::NewSpace, window, cx);
                })),
        )
}

fn space_row(
    index: usize,
    space: &Space,
    selected: bool,
    branch: Option<&str>,
    cx: &mut Context<'_, Workspace>,
) -> AnyElement {
    let id = space.id.clone();
    div()
        .id(("space", index))
        .flex()
        .items_center()
        .gap_2()
        .h(px(30.0))
        .px_2()
        .rounded_md()
        .when(selected, |row| row.bg(rgb(SELECTED)))
        .hover(|style| style.bg(rgb(HOVER)))
        .cursor_pointer()
        .child(
            div()
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .size(px(18.0))
                .rounded_sm()
                .bg(rgb(GLYPH))
                .text_xs()
                .child(SharedString::from(glyph(&space.name))),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis()
                .text_color(rgb(if selected { FOREGROUND.0 } else { MUTED }))
                .child(SharedString::from(space.name.clone())),
        )
        .children(branch.map(|branch| {
            div()
                .max_w(px(90.0))
                .min_w_0()
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis()
                .text_xs()
                .text_color(rgb(MUTED))
                .child(SharedString::from(branch.to_owned()))
        }))
        .on_click(cx.listener(move |this, _, window, cx| {
            this.chrome_action(ChromeAction::SelectSpace(id.clone()), window, cx);
        }))
        .into_any_element()
}

/// Draws the terminal list with a button for a new terminal.
fn terminals(
    terms: &[TrackedTerm],
    selected: Option<TermId>,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    div()
        .flex()
        .flex_col()
        .gap_1()
        .child(
            div()
                .id("new-terminal")
                .px_2()
                .py_1()
                .rounded_md()
                .bg(rgb(GLYPH))
                .hover(|style| style.bg(rgb(BUTTON_HOVER)))
                .cursor_pointer()
                .child("+ 새 터미널")
                .on_click(cx.listener(|this, _, window, cx| this.new_terminal(window, cx))),
        )
        .children(
            terms
                .iter()
                .map(|term| item(term, selected == Some(term.info.id), cx)),
        )
}

fn item(
    term: &TrackedTerm,
    selected: bool,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    let id = term.info.id;
    let dot = if model::is_running(term.info.state) {
        RUNNING
    } else {
        EXITED
    };
    div()
        .id(SharedString::from(format!("terminal-{id}")))
        .flex()
        .items_center()
        .gap_2()
        .px_2()
        .py_1()
        .rounded_md()
        .when(selected, |item| item.bg(rgb(SELECTED)))
        .hover(|style| style.bg(rgb(HOVER)))
        .cursor_pointer()
        .child(div().size(px(7.0)).rounded_full().bg(rgb(dot)))
        .child(SharedString::from(model::terminal_title(&term.info)))
        .on_click(cx.listener(move |this, _, window, cx| this.select(id, window, cx)))
}
