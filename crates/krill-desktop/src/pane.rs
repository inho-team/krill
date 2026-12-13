//! One pane of the split sheet: header, pane buttons, and exit or disconnect notices.

use gpui::{
    AnyElement, Context, Entity, IntoElement, MouseButton, MouseDownEvent, SharedString, deferred,
    div, prelude::*, px, rgb,
};
use krill_client::layout::PanePath;
use krill_protocol::api::{AgentState, TermInfo};
use krill_protocol::layout::SplitDir;

use crate::model;
use crate::sidebar;
use crate::terminal_view::TerminalView;
use crate::workspace::Workspace;

/// Panes narrower than this fold their buttons into a "…" menu.
pub const NARROW_WIDTH: f32 = 240.0;

/// Height of the pane header.
const HEADER_HEIGHT: f32 = 26.0;
/// Border of the pane with keyboard focus.
const ACCENT: u32 = 0x0061_afef;
/// Border of the other panes.
const EDGE: u32 = 0x0026_2a31;
/// Opacity of panes without focus.
const DIMMED: f32 = 0.75;

const RUNNING: u32 = 0x0098_c379;
const WORKING: u32 = 0x0061_afef;
const BLOCKED: u32 = 0x00e0_6c75;
const DONE: u32 = 0x00e5_c07b;
const EXITED: u32 = 0x005c_6370;
const NOTICE: u32 = 0x003a_2a2a;
const BUTTON_HOVER: u32 = 0x0034_3740;
const MENU: u32 = 0x0022_252b;

/// A request from a pane's buttons or pointer.
#[derive(Clone, Debug, PartialEq)]
pub enum PaneAction {
    /// Opens a new terminal next to the pane, to the right (`Row`) or below (`Column`).
    Split(PanePath, SplitDir),
    /// Closes the pane and its terminal.
    Close(PanePath),
    /// Shows the pane full size, or restores the split layout.
    Zoom(PanePath),
    /// Gives the pane keyboard focus.
    Focus(PanePath),
}

/// How the pane buttons are shown.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Buttons {
    /// The pane is neither hovered nor focused.
    Hidden,
    /// The four buttons sit in the header.
    Inline,
    /// The pane is narrow: a "…" button, with its menu open or closed.
    Folded {
        /// Whether the menu is showing.
        open: bool,
    },
}

/// Everything needed to draw one pane.
pub struct Pane {
    /// Position of the pane in the tab's split tree.
    pub path: PanePath,
    /// Header text: title, short working directory, and branch.
    pub title: String,
    /// Status dot color.
    pub dot: u32,
    /// Whether the pane has keyboard focus.
    pub focused: bool,
    /// Whether the pane is zoomed.
    pub zoomed: bool,
    /// How the header buttons are shown.
    pub buttons: Buttons,
    /// Exit status, disconnect, or attach error shown above the terminal.
    pub notice: Option<String>,
    /// The attached terminal, if any.
    pub view: Option<Entity<TerminalView>>,
}

/// Builds the header text `title · short cwd · branch`, skipping missing parts.
#[must_use]
pub fn header_text(
    info: Option<&TermInfo>,
    home: Option<&std::path::Path>,
    branch: Option<&str>,
) -> String {
    let Some(info) = info else {
        return "빈 칸".to_owned();
    };
    let cwd = info.cwd.as_deref().map(|cwd| match home {
        Some(home) => model::short_path(cwd, home),
        None => cwd.display().to_string(),
    });
    std::iter::once(model::terminal_title(info))
        .chain(cwd)
        .chain(branch.map(str::to_owned))
        .collect::<Vec<_>>()
        .join(" · ")
}

/// Picks the status dot color: agent state first, then whether the program runs.
#[must_use]
pub fn status_color(info: Option<&TermInfo>) -> u32 {
    let Some(info) = info else {
        return EXITED;
    };
    if !model::is_running(info.state) {
        return EXITED;
    }
    match info.status {
        Some(AgentState::Working) => WORKING,
        Some(AgentState::Blocked) => BLOCKED,
        Some(AgentState::Done) => DONE,
        Some(AgentState::Idle) | None => RUNNING,
    }
}

/// Returns the element id suffix for `path`, e.g. `r` for the root and `r01` below it.
pub(crate) fn path_key(path: &[u8]) -> String {
    std::iter::once('r')
        .chain(path.iter().map(|step| if *step == 0 { '0' } else { '1' }))
        .collect()
}

/// Draws `pane`; pointer presses focus it and the buttons send [`PaneAction`]s.
pub fn render(pane: Pane, cx: &mut Context<'_, Workspace>) -> AnyElement {
    let key = path_key(&pane.path);
    let focus_path = pane.path.clone();
    let hover_path = pane.path.clone();
    let body = body(pane.notice, pane.view);
    div()
        .id(SharedString::from(format!("pane-{key}")))
        .flex()
        .flex_col()
        .size_full()
        .min_w_0()
        .min_h_0()
        .overflow_hidden()
        .border_1()
        .border_color(rgb(if pane.focused { ACCENT } else { EDGE }))
        .when(!pane.focused, |pane| pane.opacity(DIMMED))
        .on_hover(cx.listener(move |this, hovered: &bool, _, cx| {
            this.hover_pane(&hover_path, *hovered, cx);
        }))
        .on_mouse_down(
            MouseButton::Left,
            cx.listener(move |this, _: &MouseDownEvent, window, cx| {
                this.pane_action(PaneAction::Focus(focus_path.clone()), window, cx);
            }),
        )
        .child(header(
            &pane.path,
            pane.title,
            pane.dot,
            pane.zoomed,
            pane.buttons,
            cx,
        ))
        .child(body)
        .into_any_element()
}

fn body(notice: Option<String>, view: Option<Entity<TerminalView>>) -> impl IntoElement {
    div()
        .flex()
        .flex_col()
        .flex_1()
        .min_h_0()
        .children(notice.map(|text| {
            div()
                .px_2()
                .py_1()
                .text_sm()
                .bg(rgb(NOTICE))
                .child(SharedString::from(text))
        }))
        .child(div().flex_1().min_h_0().children(view))
}

fn header(
    path: &PanePath,
    title: String,
    dot: u32,
    zoomed: bool,
    buttons: Buttons,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap_2()
        .h(px(HEADER_HEIGHT))
        .px_2()
        .bg(rgb(sidebar::BACKGROUND))
        .text_xs()
        .child(
            div()
                .flex_none()
                .text_color(rgb(sidebar::MUTED))
                .child(">_"),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis()
                .child(SharedString::from(title)),
        )
        .child(div().flex_none().size(px(7.0)).rounded_full().bg(rgb(dot)))
        .children(pane_buttons(path, zoomed, buttons, cx))
}

/// The four pane actions with their labels.
fn actions(path: &PanePath, zoomed: bool) -> [(&'static str, PaneAction); 4] {
    [
        ("⇥", PaneAction::Split(path.clone(), SplitDir::Row)),
        ("⤓", PaneAction::Split(path.clone(), SplitDir::Column)),
        (
            if zoomed { "⤡" } else { "⤢" },
            PaneAction::Zoom(path.clone()),
        ),
        ("✕", PaneAction::Close(path.clone())),
    ]
}

fn action_buttons(
    key: &str,
    path: &PanePath,
    zoomed: bool,
    cx: &mut Context<'_, Workspace>,
) -> Vec<AnyElement> {
    let mut buttons = Vec::with_capacity(4);
    for (index, (label, action)) in actions(path, zoomed).into_iter().enumerate() {
        buttons.push(button(&format!("{key}-{index}"), label, action, cx).into_any_element());
    }
    buttons
}

fn pane_buttons(
    path: &PanePath,
    zoomed: bool,
    buttons: Buttons,
    cx: &mut Context<'_, Workspace>,
) -> Option<AnyElement> {
    let key = path_key(path);
    match buttons {
        Buttons::Hidden => None,
        Buttons::Inline => Some(
            div()
                .flex()
                .flex_none()
                .gap_1()
                .children(action_buttons(&key, path, zoomed, cx))
                .into_any_element(),
        ),
        Buttons::Folded { open } => Some(folded(path, &key, zoomed, open, cx)),
    }
}

fn folded(
    path: &PanePath,
    key: &str,
    zoomed: bool,
    open: bool,
    cx: &mut Context<'_, Workspace>,
) -> AnyElement {
    let more = |id: String, cx: &mut Context<'_, Workspace>| {
        let toggle_path = path.clone();
        div()
            .id(SharedString::from(id))
            .px_1()
            .rounded_sm()
            .cursor_pointer()
            .hover(|style| style.bg(rgb(BUTTON_HOVER)))
            .child("…")
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(cx.listener(move |this, _, _, cx| this.toggle_pane_menu(&toggle_path, cx)))
    };
    // The open menu covers its own "…" so pressing it again closes the menu instead of
    // counting as a press outside that closes and then reopens it.
    let menu = open.then(|| {
        deferred(
            div()
                .absolute()
                .top_0()
                .right_0()
                .flex()
                .flex_col()
                .items_end()
                .p_1()
                .gap_1()
                .rounded_md()
                .bg(rgb(MENU))
                .border_1()
                .border_color(rgb(EDGE))
                .occlude()
                .on_mouse_down_out(cx.listener(|this, _: &MouseDownEvent, _, cx| {
                    this.close_pane_menu(cx);
                }))
                .child(more(format!("pane-less-{key}"), cx))
                .children(action_buttons(&format!("{key}-menu"), path, zoomed, cx)),
        )
        .with_priority(1)
    });
    div()
        .relative()
        .flex_none()
        .child(more(format!("pane-more-{key}"), cx))
        .children(menu)
        .into_any_element()
}

fn button(
    id: &str,
    label: &'static str,
    action: PaneAction,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement {
    div()
        .id(SharedString::from(format!("pane-button-{id}")))
        .px_1()
        .rounded_sm()
        .cursor_pointer()
        .text_color(rgb(sidebar::MUTED))
        .hover(|style| style.bg(rgb(BUTTON_HOVER)))
        .child(label)
        // Buttons act on click; the press must not also refocus the terminal.
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .on_click(cx.listener(move |this, _, window, cx| {
            this.close_pane_menu(cx);
            this.pane_action(action.clone(), window, cx);
        }))
}
