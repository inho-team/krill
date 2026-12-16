//! Tab row above the panes: titles, status dots, rename, close, new tab, and drag reorder.

use gpui::{
    AnyElement, ClickEvent, Context, Div, DragMoveEvent, Entity, IntoElement, MouseButton, Render,
    SharedString, Stateful, Window, div, prelude::*, px, rgb,
};
use krill_client::layout::edit::panes;
use krill_client::watch::TrackedTerm;
use krill_protocol::api::{AgentState, TermInfo};
use krill_protocol::layout::Tab;

use crate::model;
use crate::pane;
use crate::text_field::TextField;
use crate::theme;
use crate::workspace::Workspace;

/// Height of the tab row.
pub const HEIGHT: f32 = 40.0;
/// Widest a tab title is drawn before it is cut with an ellipsis.
const TITLE_MAX: f32 = 170.0;
/// Width of the rename field.
const FIELD_WIDTH: f32 = 160.0;

/// A request from the sidebar's space list or the tab row.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ChromeAction {
    /// Shows the space with this identifier.
    SelectSpace(String),
    /// Adds a space.
    NewSpace,
    /// Shows the tab with this identifier in the selected space.
    SelectTab(String),
    /// Adds a tab with a new shell to the selected space.
    NewTab,
    /// Adds a browser tab to the selected space.
    NewBrowser,
    /// Closes the tab and its terminals.
    CloseTab(String),
    /// Sets the tab's title; an empty title clears it.
    RenameTab(String, String),
    /// Moves the tab to this index of its space, counted after taking it out.
    MoveTab(String, usize),
    /// Shows the open file tab of this path in the selected space.
    SelectFile(String),
    /// Closes the file tab of this path in the selected space.
    CloseFile(String),
}

/// What a tab mostly holds, which picks its icon.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TabKind {
    /// Only shells and other programs.
    Shell,
    /// At least one agent terminal.
    Agent,
    /// A file viewer kept by this client only; its id is the file's path.
    File,
    /// A wiki page kept by this client only, among the file tabs; its id is the page key.
    Wiki,
    /// The Inbox, kept by this client only among the file tabs.
    Inbox,
    /// A web page kept by this client only among the file tabs.
    Browser,
}

impl TabKind {
    /// Returns the icon drawn before the title.
    #[must_use]
    pub const fn icon(self) -> &'static str {
        match self {
            Self::Shell => ">_",
            Self::Agent => "◆",
            Self::File => "▤",
            Self::Wiki => "≡",
            Self::Inbox => "✉",
            Self::Browser => "◎",
        }
    }
}

/// Everything needed to draw one tab.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TabItem {
    /// Tab identifier.
    pub id: String,
    /// Title shown on the tab.
    pub title: String,
    /// Status dot color; a file tab has one only while it has unsaved changes.
    pub dot: Option<u32>,
    /// What the tab holds.
    pub kind: TabKind,
    /// Whether this is the tab on screen.
    pub selected: bool,
}

impl TabItem {
    /// Builds the drawing state of `tab`.
    #[must_use]
    pub fn new(tab: &Tab, terms: &[TrackedTerm], selected: bool) -> Self {
        Self {
            id: tab.id.clone(),
            title: model::tab_title(tab, terms),
            dot: Some(tab_dot(tab, terms)),
            kind: tab_kind(tab, terms),
            selected,
        }
    }
}

/// A tab being dragged to a new position.
#[derive(Clone, Debug)]
pub struct TabDrag {
    /// Identifier of the dragged tab.
    pub id: String,
    title: SharedString,
}

/// Returns the slot (0 to `widths.len()`) a tab dropped at `x` goes to.
///
/// `x` is measured from the left edge of the first tab and `widths` are the tabs' widths in
/// order; the slot is the number of tabs whose middle lies left of `x`.
#[must_use]
pub fn drop_index(x: f32, widths: &[f32]) -> usize {
    let mut start = 0.0;
    for (index, width) in widths.iter().enumerate() {
        if x < start + width / 2.0 {
            return index;
        }
        start += width;
    }
    widths.len()
}

/// Converts a drop `slot` into the index the tab at `from` takes once it is taken out.
#[must_use]
pub fn move_target(from: usize, slot: usize) -> usize {
    if slot > from { slot - 1 } else { slot }
}

/// Ranks a pane for the tab dot: an agent needing input first, then finished work,
/// working, idle, a plain shell, and a missing terminal last.
fn dot_rank(info: Option<&TermInfo>) -> u8 {
    let Some(info) = info else {
        return 5;
    };
    if !model::is_running(info.state) {
        return 1;
    }
    match info.status {
        Some(AgentState::Blocked) => 0,
        Some(AgentState::Done) => 1,
        Some(AgentState::Working) => 2,
        Some(AgentState::Idle) => 3,
        None => 4,
    }
}

/// Picks the dot of the tab's most notable pane.
fn tab_dot(tab: &Tab, terms: &[TrackedTerm]) -> u32 {
    let info = |id: Option<u32>| {
        id.and_then(|id| terms.iter().find(|term| term.info.id == id))
            .map(|term| &term.info)
    };
    let shown = panes(&tab.root)
        .into_iter()
        .map(|(_, term)| info(term))
        .min_by_key(|info| dot_rank(*info))
        .flatten();
    pane::status_color(shown)
}

/// Returns [`TabKind::Agent`] when any pane of `tab` shows an agent terminal.
#[must_use]
pub fn tab_kind(tab: &Tab, terms: &[TrackedTerm]) -> TabKind {
    let agent = panes(&tab.root).into_iter().any(|(_, id)| {
        id.and_then(|id| terms.iter().find(|term| term.info.id == id))
            .is_some_and(|term| term.info.agent.is_some())
    });
    if agent {
        TabKind::Agent
    } else {
        TabKind::Shell
    }
}

/// Draws the row: the tabs, "+" for a new tab, a button for a browser tab, and
/// `trailing` at the right end.
///
/// `editing` names the tab whose title is being renamed and the field that edits it.
pub fn render(
    tabs: Vec<TabItem>,
    editing: Option<(&str, &Entity<TextField>)>,
    trailing: AnyElement,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    let items: Vec<AnyElement> = tabs
        .into_iter()
        .enumerate()
        .map(|(index, item)| {
            let field = editing
                .filter(|(id, _)| *id == item.id)
                .map(|(_, field)| field.clone());
            tab(index, &item, field, cx)
        })
        .collect();
    let strip = div()
        .id("tab-strip")
        .flex()
        .h_full()
        .min_w_0()
        .overflow_hidden()
        .children(items)
        .on_drag_move(cx.listener(|this, event: &DragMoveEvent<TabDrag>, _, _| {
            this.track_tab_pointer(f32::from(event.event.position.x));
        }))
        .on_drop(cx.listener(|this, drag: &TabDrag, window, cx| {
            this.drop_tab(&drag.id, window, cx);
        }));
    div()
        .flex()
        .flex_none()
        .items_center()
        .h(px(HEIGHT))
        .w_full()
        .bg(rgb(theme::PANEL))
        .border_b_1()
        .border_color(rgb(theme::LINE))
        .text_sm()
        .child(strip)
        .child(
            div()
                .id("new-tab")
                .flex_none()
                .mx_1()
                .px_2()
                .rounded_sm()
                .cursor_pointer()
                .text_color(rgb(theme::MUTED))
                .hover(|style| style.bg(rgb(theme::HOVER)))
                .child("+")
                .on_click(cx.listener(|this, _, window, cx| {
                    this.chrome_action(ChromeAction::NewTab, window, cx);
                })),
        )
        .child(
            div()
                .id("new-browser")
                .flex_none()
                .px_2()
                .rounded_sm()
                .cursor_pointer()
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .hover(|style| style.bg(rgb(theme::HOVER)))
                .child(TabKind::Browser.icon())
                .on_click(cx.listener(|this, _, window, cx| {
                    this.chrome_action(ChromeAction::NewBrowser, window, cx);
                })),
        )
        .child(div().flex_1())
        .child(trailing)
}

fn tab(
    index: usize,
    item: &TabItem,
    field: Option<Entity<TextField>>,
    cx: &mut Context<'_, Workspace>,
) -> AnyElement {
    let editing = field.is_some();
    let title: AnyElement = match field {
        Some(field) => div()
            .w(px(FIELD_WIDTH))
            // Presses in the field place the cursor; they must not select or drag the tab.
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(field)
            .into_any_element(),
        None => div()
            .max_w(px(TITLE_MAX))
            .overflow_hidden()
            .whitespace_nowrap()
            .text_ellipsis()
            .child(SharedString::from(item.title.clone()))
            .into_any_element(),
    };
    // Wiki pages, the Inbox, and web pages sit among the file tabs and are selected and
    // closed like them.
    let file = matches!(
        item.kind,
        TabKind::File | TabKind::Wiki | TabKind::Inbox | TabKind::Browser
    );
    let close = item.selected.then(|| {
        let action = if file {
            ChromeAction::CloseFile(item.id.clone())
        } else {
            ChromeAction::CloseTab(item.id.clone())
        };
        close_button(action, cx)
    });
    let tab = frame(index, item.selected)
        .child(icon(item.kind))
        .child(title)
        .children(item.dot.map(dot))
        .children(close);
    if file {
        let path = item.id.clone();
        // File tabs are not renamed or moved, so every click just shows them.
        return tab
            .on_click(cx.listener(move |this, _, window, cx| {
                this.chrome_action(ChromeAction::SelectFile(path.clone()), window, cx);
            }))
            .into_any_element();
    }
    let drag = TabDrag {
        id: item.id.clone(),
        title: SharedString::from(item.title.clone()),
    };
    let measured = item.id.clone();
    let clicked = item.id.clone();
    tab.when(!editing, |tab| {
        tab.on_drag(drag, |drag, _, _, cx| {
            cx.new(|_| Ghost {
                title: drag.title.clone(),
            })
        })
    })
    .on_drag_move(
        cx.listener(move |this, event: &DragMoveEvent<TabDrag>, _, _| {
            let bounds = event.bounds;
            this.track_tab(
                &measured,
                f32::from(bounds.origin.x),
                f32::from(bounds.size.width),
            );
        }),
    )
    .on_click(cx.listener(move |this, event: &ClickEvent, window, cx| {
        this.tab_clicked(&clicked, event.click_count(), window, cx);
    }))
    .into_any_element()
}

/// The tab's box, with the selected look when `selected`.
fn frame(index: usize, selected: bool) -> Stateful<Div> {
    div()
        .id(("tab", index))
        .flex()
        .flex_none()
        .items_center()
        .gap_2()
        .h_full()
        .px_4()
        .relative()
        .border_r_1()
        .border_color(rgb(theme::LINE))
        .cursor_pointer()
        .text_color(rgb(if selected { theme::TEXT } else { theme::MUTED }))
        .when(selected, |tab| tab.bg(rgb(theme::BG)).child(accent_line()))
        .when(!selected, |tab| {
            tab.hover(|style| style.bg(rgb(theme::HOVER)))
        })
}

/// The amber line on top of the selected tab.
fn accent_line() -> impl IntoElement {
    div()
        .absolute()
        .top_0()
        .left_0()
        .right_0()
        .h(px(2.0))
        .bg(rgb(theme::AMBER))
}

fn icon(kind: TabKind) -> impl IntoElement {
    div()
        .text_xs()
        .text_color(rgb(theme::MUTED))
        .child(kind.icon())
}

fn dot(color: u32) -> impl IntoElement {
    div()
        .flex_none()
        .size(px(7.0))
        .rounded_full()
        .bg(rgb(color))
}

fn close_button(action: ChromeAction, cx: &mut Context<'_, Workspace>) -> impl IntoElement {
    div()
        .id("tab-close")
        .flex_none()
        .px_1()
        .rounded_sm()
        .text_xs()
        .text_color(rgb(theme::MUTED))
        .hover(|style| style.bg(rgb(theme::HOVER)))
        .child("✕")
        // The press must not start a drag of the tab under it.
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .on_click(cx.listener(move |this, _, window, cx| {
            cx.stop_propagation();
            this.chrome_action(action.clone(), window, cx);
        }))
}

/// The tab drawn under the pointer while it is dragged.
struct Ghost {
    title: SharedString,
}

impl Render for Ghost {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<'_, Self>) -> impl IntoElement {
        div()
            .px_3()
            .py_1()
            .rounded_md()
            .bg(rgb(theme::ACTIVE))
            .text_sm()
            .text_color(rgb(theme::TEXT))
            .opacity(0.85)
            .child(self.title.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agent_tabs_use_the_agent_icon() {
        assert_ne!(TabKind::Agent.icon(), TabKind::Shell.icon());
        assert_ne!(TabKind::File.icon(), TabKind::Shell.icon());
        assert_ne!(TabKind::File.icon(), TabKind::Agent.icon());
        assert_ne!(TabKind::Wiki.icon(), TabKind::File.icon());
        assert_ne!(TabKind::Inbox.icon(), TabKind::Wiki.icon());
        assert_ne!(TabKind::Browser.icon(), TabKind::Inbox.icon());
        assert_ne!(TabKind::Browser.icon(), TabKind::File.icon());
    }

    #[test]
    fn drop_index_maps_pointer_to_slot() {
        let widths = [100.0, 50.0, 80.0];
        assert_eq!(drop_index(-5.0, &widths), 0);
        assert_eq!(drop_index(49.0, &widths), 0);
        assert_eq!(drop_index(51.0, &widths), 1);
        assert_eq!(drop_index(124.0, &widths), 1);
        assert_eq!(drop_index(126.0, &widths), 2);
        assert_eq!(drop_index(189.0, &widths), 2);
        assert_eq!(drop_index(191.0, &widths), 3);
        assert_eq!(drop_index(1000.0, &widths), 3);
        assert_eq!(drop_index(f32::NAN, &widths), 3);
        assert_eq!(drop_index(10.0, &[]), 0);
        // A slot after the dragged tab shifts left once it is taken out.
        assert_eq!(move_target(0, 3), 2);
        assert_eq!(move_target(2, 0), 0);
        assert_eq!(move_target(1, 1), 1);
        assert_eq!(move_target(1, 2), 1);
    }
}
