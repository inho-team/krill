//! Sidebar with two tabs: agents grouped by space, and spaces with their worktrees.

use std::collections::HashSet;

use gpui::{AnyElement, Context, IntoElement, SharedString, div, prelude::*, px, rgb};
use krill_client::watch::TrackedTerm;
use krill_protocol::api::{AgentState, TermId};
use krill_protocol::layout::Space;

use crate::agents::{self, AgentGroup, AgentRow};
use crate::model;
use crate::tab_row::ChromeAction;
use crate::text;
use crate::theme;
use crate::workspace::Workspace;

/// Sidebar width in pixels until the user drags it.
pub const WIDTH: f32 = 248.0;
/// Narrowest the sidebar can be dragged.
pub const MIN_WIDTH: f32 = 180.0;
/// Widest the sidebar can be dragged.
pub const MAX_WIDTH: f32 = 420.0;
/// Width of the folded sidebar.
pub const RAIL_WIDTH: f32 = 52.0;
/// Windows narrower than this show the rail whatever the user chose.
pub const NARROW_WINDOW: f32 = 760.0;

/// Returns the sidebar width for a drag that put its edge at `x`.
#[must_use]
pub fn drag_width(x: f32) -> f32 {
    x.clamp(MIN_WIDTH, MAX_WIDTH)
}

/// Returns the state the rail marks a space with: blocked over done, else none.
#[must_use]
pub fn rail_state(groups: &[AgentGroup], space: &str) -> Option<AgentState> {
    groups
        .iter()
        .filter(|group| group.space.as_deref() == Some(space))
        .flat_map(|group| &group.rows)
        .map(|row| row.state)
        .min_by_key(|state| agents::state_rank(*state))
        .flatten()
        .filter(|state| matches!(state, AgentState::Blocked | AgentState::Done))
}

/// Which list the sidebar shows.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SidebarTab {
    /// Agents grouped by space.
    #[default]
    Agents,
    /// Spaces, worktrees and terminals.
    Spaces,
}

/// The space list as the sidebar shows it.
pub struct Spaces<'a> {
    /// Spaces in layout order.
    pub spaces: &'a [Space],
    /// Identifier of the selected space.
    pub selected: Option<&'a str>,
    /// Branch of the selected space, if known.
    pub branch: Option<&'a str>,
}

/// One managed worktree under the selected space.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorktreeRow {
    /// Worktree identifier.
    pub id: i64,
    /// Display name, else name.
    pub label: String,
    /// Checked-out branch.
    pub branch: String,
    /// Free-form status set on the worktree.
    pub status: Option<String>,
    /// Whether a space is bound to it.
    pub bound: bool,
    /// Whether it is the selected space's worktree.
    pub current: bool,
}

/// Everything the sidebar draws.
pub struct SidebarState<'a> {
    /// Tab shown.
    pub tab: SidebarTab,
    /// Spaces for the Spaces tab.
    pub spaces: Spaces<'a>,
    /// Agent groups for the Agents tab.
    pub groups: Vec<AgentGroup>,
    /// Keys of folded agent groups.
    pub collapsed: &'a HashSet<String>,
    /// Worktrees of the selected space's repository, with its name.
    pub worktrees: Option<(String, Vec<WorktreeRow>)>,
    /// Why the worktree list could not be read.
    pub catalog_error: Option<&'a str>,
    /// All terminals, for the terminal list.
    pub terms: &'a [TrackedTerm],
    /// Terminal of the focused pane.
    pub selected: Option<TermId>,
    /// Open Inbox items, once counted.
    pub inbox: Option<usize>,
    /// Machine shown, for the switcher row.
    pub machine: MachineRow,
}

/// The machine switcher row at the bottom of the sidebar.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MachineRow {
    /// Name of the machine shown.
    pub name: String,
    /// Why the connection is down, while it is reconnecting.
    pub warning: Option<String>,
}

/// Returns the upper-cased first character of `name`, the space's glyph.
#[must_use]
pub fn glyph(name: &str) -> String {
    agents::initial(name)
}

/// Returns the key that remembers whether `group` is folded.
#[must_use]
pub fn group_key(group: &AgentGroup) -> String {
    group.space.clone().unwrap_or_default()
}

/// Draws the sidebar.
pub fn render(
    state: &SidebarState<'_>,
    width: f32,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    let agent_count = state.groups.iter().map(|group| group.rows.len()).sum();
    let header = header(
        state.tab,
        agent_count,
        state.spaces.spaces.len(),
        state.inbox,
        cx,
    );
    let body: AnyElement = match state.tab {
        SidebarTab::Agents => agent_list(&state.groups, state.collapsed, state.selected, cx),
        SidebarTab::Spaces => space_list(state, cx),
    };
    div()
        .flex()
        .flex_col()
        .w(px(width))
        .h_full()
        .flex_none()
        .bg(rgb(theme::PANEL))
        .border_r_1()
        .border_color(rgb(theme::LINE))
        .text_sm()
        .child(header)
        .child(
            div()
                .id("sidebar-body")
                .flex()
                .flex_col()
                .flex_1()
                .min_h_0()
                .overflow_y_scroll()
                .p_2()
                .gap_1()
                .child(body),
        )
        .child(machine_row(&state.machine, cx))
}

fn machine_row(machine: &MachineRow, cx: &mut Context<'_, Workspace>) -> impl IntoElement + use<> {
    let warning = machine.warning.is_some();
    div()
        .id("machine-row")
        .flex()
        .flex_col()
        .flex_none()
        .px_3()
        .py_2()
        .border_t_1()
        .border_color(rgb(theme::LINE))
        .cursor_pointer()
        .hover(|row| row.bg(rgb(theme::HOVER)))
        .child(
            div()
                .flex()
                .items_center()
                .gap_2()
                .child(
                    div()
                        .text_color(rgb(if warning { theme::AMBER } else { theme::MUTED }))
                        .child(if warning { "⚠" } else { "⌂" }),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .overflow_hidden()
                        .whitespace_nowrap()
                        .text_ellipsis()
                        .child(SharedString::from(machine.name.clone())),
                )
                .child(div().text_xs().text_color(rgb(theme::MUTED)).child("⌄")),
        )
        .children(machine.warning.clone().map(|warning| {
            div()
                .text_xs()
                .text_color(rgb(theme::AMBER))
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis()
                .child(SharedString::from(warning))
        }))
        .on_click(cx.listener(|this, _, _, cx| this.toggle_machine_menu(cx)))
}

/// Draws the folded sidebar: an unfold button and one glyph per space with its mark.
pub fn render_rail(
    state: &SidebarState<'_>,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    let spaces = &state.spaces;
    let glyphs: Vec<AnyElement> = spaces
        .spaces
        .iter()
        .enumerate()
        .map(|(index, space)| {
            let chosen = spaces.selected == Some(space.id.as_str());
            let mark = rail_state(&state.groups, &space.id);
            rail_space(index, space, chosen, mark, cx)
        })
        .collect();
    div()
        .flex()
        .flex_col()
        .items_center()
        .gap_2()
        .w(px(RAIL_WIDTH))
        .h_full()
        .flex_none()
        .pt_2()
        .bg(rgb(theme::PANEL))
        .border_r_1()
        .border_color(rgb(theme::LINE))
        .child(
            div()
                .id("unfold-sidebar")
                .px_2()
                .rounded_sm()
                .cursor_pointer()
                .text_color(rgb(theme::MUTED))
                .hover(|style| style.bg(rgb(theme::HOVER)))
                .child("»")
                .on_click(cx.listener(|this, _, _, cx| this.toggle_sidebar(cx))),
        )
        .child(inbox_button("rail-inbox", state.inbox, cx))
        .children(glyphs)
        .child(div().flex_1())
        .child(
            div()
                .id("rail-machine")
                .mb_2()
                .px_2()
                .rounded_sm()
                .cursor_pointer()
                .text_color(rgb(if state.machine.warning.is_some() {
                    theme::AMBER
                } else {
                    theme::MUTED
                }))
                .hover(|style| style.bg(rgb(theme::HOVER)))
                .child(if state.machine.warning.is_some() {
                    "⚠"
                } else {
                    "⌂"
                })
                .on_click(cx.listener(|this, _, _, cx| this.toggle_machine_menu(cx))),
        )
}

fn rail_space(
    index: usize,
    space: &Space,
    chosen: bool,
    mark: Option<AgentState>,
    cx: &mut Context<'_, Workspace>,
) -> AnyElement {
    let id = space.id.clone();
    div()
        .id(("rail-space", index))
        .relative()
        .flex()
        .items_center()
        .justify_center()
        .size(px(30.0))
        .rounded_md()
        .cursor_pointer()
        .bg(rgb(if chosen { theme::ACTIVE } else { theme::LINE2 }))
        .hover(|style| style.bg(rgb(theme::HOVER)))
        .text_sm()
        .text_color(rgb(if chosen { theme::TEXT } else { theme::TEXT4 }))
        .child(SharedString::from(glyph(&space.name)))
        .children(mark.map(|state| {
            div()
                .absolute()
                .top(px(-2.0))
                .right(px(-2.0))
                .size(px(9.0))
                .rounded_full()
                .border_2()
                .border_color(rgb(theme::PANEL))
                .bg(rgb(theme::agent_badge(Some(state)).text))
        }))
        .on_click(cx.listener(move |this, _, window, cx| {
            this.chrome_action(ChromeAction::SelectSpace(id.clone()), window, cx);
        }))
        .into_any_element()
}

fn header(
    tab: SidebarTab,
    agents: usize,
    spaces: usize,
    inbox: Option<usize>,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    // The tabs give way first, so the buttons on the right stay inside a narrow sidebar.
    let tabs = div()
        .flex()
        .flex_1()
        .min_w_0()
        .h_full()
        .items_center()
        .gap_3()
        .overflow_hidden()
        .child(tab_button(
            SidebarTab::Agents,
            text::shell::AGENTS_TAB.get(),
            agents,
            tab,
            cx,
        ))
        .child(tab_button(
            SidebarTab::Spaces,
            text::shell::SPACES_TAB.get(),
            spaces,
            tab,
            cx,
        ));
    let buttons = div()
        .flex()
        .flex_none()
        .items_center()
        .gap_0p5()
        .child(inbox_button("inbox-button", inbox, cx))
        .child(
            div()
                .id("fold-sidebar")
                .px_1()
                .rounded_sm()
                .cursor_pointer()
                .text_color(rgb(theme::MUTED))
                .hover(|style| style.bg(rgb(theme::HOVER)))
                .child("«")
                .on_click(cx.listener(|this, _, _, cx| this.toggle_sidebar(cx))),
        )
        .child(
            div()
                .id("new-space")
                .px_1()
                .rounded_sm()
                .cursor_pointer()
                .text_color(rgb(theme::MUTED))
                .hover(|style| style.bg(rgb(theme::HOVER)))
                .child("+")
                .on_click(cx.listener(|this, _, window, cx| {
                    this.chrome_action(ChromeAction::NewSpace, window, cx);
                })),
        );
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap_2()
        .h(px(40.0))
        .px_3()
        .border_b_1()
        .border_color(rgb(theme::LINE))
        .child(tabs)
        .child(buttons)
}

/// Returns the count drawn on the Inbox button, or `None` when nothing is open.
#[must_use]
pub fn inbox_badge(count: Option<usize>) -> Option<String> {
    match count {
        Some(count) if count > 99 => Some("99+".to_owned()),
        Some(count) if count > 0 => Some(count.to_string()),
        _ => None,
    }
}

/// The button that opens the Inbox tab, with the open-item count.
fn inbox_button(
    id: &'static str,
    count: Option<usize>,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    let badge = inbox_badge(count);
    let open = badge.is_some();
    div()
        .id(id)
        .relative()
        .flex()
        .items_center()
        .gap_1()
        .px_1()
        .rounded_sm()
        .cursor_pointer()
        .text_color(rgb(if open { theme::TEXT2 } else { theme::MUTED }))
        .hover(|style| style.bg(rgb(theme::HOVER)))
        .child("✉")
        .children(badge.map(|label| {
            div()
                .px(px(5.0))
                .rounded_full()
                .bg(rgb(theme::RED_BG))
                .text_xs()
                .text_color(rgb(theme::RED_TEXT))
                .child(label)
        }))
        .on_click(cx.listener(|this, _, window, cx| this.show_inbox(window, cx)))
}

fn tab_button(
    tab: SidebarTab,
    label: &'static str,
    count: usize,
    shown: SidebarTab,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    let active = tab == shown;
    div()
        .id(label)
        .flex()
        .items_center()
        .flex_none()
        .gap_1()
        .h_full()
        .cursor_pointer()
        .border_b_2()
        .border_color(rgb(if active { theme::AMBER } else { theme::PANEL }))
        .text_color(rgb(if active { theme::TEXT } else { theme::MUTED }))
        .font_weight(if active {
            gpui::FontWeight::SEMIBOLD
        } else {
            gpui::FontWeight::NORMAL
        })
        .child(label)
        .child(
            div()
                .text_xs()
                .text_color(rgb(theme::MUTED2))
                .child(SharedString::from(count.to_string())),
        )
        .on_click(cx.listener(move |this, _, window, cx| this.show_sidebar_tab(tab, window, cx)))
}

fn agent_list(
    groups: &[AgentGroup],
    collapsed: &HashSet<String>,
    selected: Option<TermId>,
    cx: &mut Context<'_, Workspace>,
) -> AnyElement {
    if groups.is_empty() {
        return hint(text::shell::NO_AGENTS.get()).into_any_element();
    }
    let mut column = div().flex().flex_col().gap_1();
    for group in groups {
        let key = group_key(group);
        let folded = collapsed.contains(&key);
        column = column.child(group_header(group, &key, folded, cx));
        if !folded {
            column = column.children(
                group
                    .rows
                    .iter()
                    .map(|row| agent_row(row, selected == Some(row.id), cx)),
            );
        }
    }
    column.into_any_element()
}

fn group_header(
    group: &AgentGroup,
    key: &str,
    folded: bool,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    let toggled = key.to_owned();
    div()
        .id(SharedString::from(format!("group-{key}")))
        .flex()
        .items_center()
        .gap_2()
        .h(px(28.0))
        .px_2()
        .mt_1()
        .rounded_md()
        .cursor_pointer()
        .hover(|style| style.bg(rgb(theme::HOVER)))
        .text_xs()
        .child(
            div()
                .text_color(rgb(theme::MUTED2))
                .child(if folded { "›" } else { "⌄" }),
        )
        .child(
            div()
                .font_weight(gpui::FontWeight::SEMIBOLD)
                .text_color(rgb(theme::TEXT3))
                .child(SharedString::from(group.name.clone())),
        )
        .child(
            div()
                .text_color(rgb(theme::MUTED2))
                .child(SharedString::from(group.rows.len().to_string())),
        )
        .on_click(cx.listener(move |this, _, _, cx| this.toggle_agent_group(&toggled, cx)))
}

fn agent_row(
    row: &AgentRow,
    selected: bool,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    let id = row.id;
    let badge = theme::agent_badge(row.state);
    div()
        .id(SharedString::from(format!("agent-{id}")))
        .flex()
        .items_center()
        .gap_2()
        .px_2()
        .py(px(6.0))
        .rounded_md()
        .cursor_pointer()
        .when(selected, |item| item.bg(rgb(theme::ACTIVE)))
        .hover(|style| style.bg(rgb(theme::HOVER)))
        .child(avatar(&row.name, agents::avatar_color(id)))
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(agent_title(row, badge))
                .child(
                    div()
                        .text_xs()
                        .overflow_hidden()
                        .whitespace_nowrap()
                        .text_ellipsis()
                        .text_color(rgb(if row.state == Some(AgentState::Blocked) {
                            theme::RED_TEXT
                        } else {
                            theme::MUTED
                        }))
                        .child(SharedString::from(row.detail.clone())),
                ),
        )
        .on_click(cx.listener(move |this, _, window, cx| this.show_terminal(id, window, cx)))
}

fn agent_title(row: &AgentRow, badge: theme::Badge) -> impl IntoElement + use<> {
    div()
        .flex()
        .items_center()
        .gap(px(6.0))
        .child(
            div()
                .min_w_0()
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis()
                .font_weight(gpui::FontWeight::SEMIBOLD)
                .text_color(rgb(theme::TEXT))
                .child(SharedString::from(row.name.clone())),
        )
        .child(
            div()
                .flex_none()
                .px(px(6.0))
                .rounded_sm()
                .text_xs()
                .bg(rgb(badge.background))
                .text_color(rgb(badge.text))
                .child(agents::state_label(row.state)),
        )
        .children(row.engine.map(|letter| {
            div()
                .flex_none()
                .px_1()
                .rounded_sm()
                .text_xs()
                .bg(rgb(theme::TAG_AMBER))
                .text_color(rgb(theme::ENGINE_CLAUDE))
                .child(letter)
        }))
}

fn avatar(name: &str, color: u32) -> impl IntoElement + use<> {
    div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(px(28.0))
        .rounded_full()
        .bg(rgb(color))
        .text_xs()
        .font_weight(gpui::FontWeight::SEMIBOLD)
        .text_color(rgb(theme::TEXT))
        .child(SharedString::from(agents::initial(name)))
}

fn hint(text: &'static str) -> impl IntoElement + use<> {
    div()
        .px_2()
        .py_2()
        .text_xs()
        .text_color(rgb(theme::MUTED))
        .child(text)
}

fn space_list(state: &SidebarState<'_>, cx: &mut Context<'_, Workspace>) -> AnyElement {
    let spaces = &state.spaces;
    let mut column = div().flex().flex_col().gap_1();
    for (index, space) in spaces.spaces.iter().enumerate() {
        let chosen = spaces.selected == Some(space.id.as_str());
        column = column.child(space_row(
            index,
            space,
            chosen,
            spaces.branch.filter(|_| chosen),
            cx,
        ));
        if chosen {
            column = column.children(worktree_rows(state, cx));
        }
    }
    column
        .child(div().h(px(8.0)))
        .child(section_label(text::shell::TERMINALS_SECTION.get()))
        .child(terminals(state.terms, state.selected, cx))
        .into_any_element()
}

fn worktree_rows(state: &SidebarState<'_>, cx: &mut Context<'_, Workspace>) -> Vec<AnyElement> {
    if let Some(error) = state.catalog_error {
        return vec![
            div()
                .pl(px(30.0))
                .text_xs()
                .text_color(rgb(theme::RED_TEXT))
                .child(SharedString::from(error.to_owned()))
                .into_any_element(),
        ];
    }
    let Some((repo, rows)) = &state.worktrees else {
        return Vec::new();
    };
    let mut items = vec![
        div()
            .pl(px(30.0))
            .text_xs()
            .text_color(rgb(theme::MUTED2))
            .child(SharedString::from(text::shell::repo_worktrees(repo)))
            .into_any_element(),
    ];
    if rows.is_empty() {
        items.push(
            div()
                .pl(px(30.0))
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .child(text::shell::NO_WORKTREES.get())
                .into_any_element(),
        );
    }
    items.extend(rows.iter().map(|row| worktree_row(row, cx)));
    items
}

fn worktree_row(row: &WorktreeRow, cx: &mut Context<'_, Workspace>) -> AnyElement {
    let id = row.id;
    let meta = row
        .status
        .iter()
        .cloned()
        .chain(row.bound.then(|| text::shell::HAS_SPACE.get().to_owned()))
        .collect::<Vec<_>>()
        .join(" · ");
    div()
        .id(SharedString::from(format!("worktree-{id}")))
        .flex()
        .items_center()
        .gap_2()
        .h(px(26.0))
        .pl(px(22.0))
        .pr_2()
        .rounded_md()
        .cursor_pointer()
        .when(row.current, |item| item.bg(rgb(theme::ACTIVE)))
        .hover(|style| style.bg(rgb(theme::HOVER)))
        .text_xs()
        .child(div().text_color(rgb(theme::MUTED2)).child("⑂"))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis()
                .text_color(rgb(if row.current {
                    theme::TEXT
                } else {
                    theme::TEXT3
                }))
                .child(SharedString::from(worktree_title(row))),
        )
        .child(
            div()
                .text_color(rgb(theme::MUTED2))
                .child(SharedString::from(meta)),
        )
        .on_click(cx.listener(move |this, _, window, cx| this.open_worktree(id, window, cx)))
        .into_any_element()
}

/// Names a worktree row by its label, adding the branch when it differs.
fn worktree_title(row: &WorktreeRow) -> String {
    if row.label == row.branch {
        row.label.clone()
    } else {
        format!("{} · {}", row.label, row.branch)
    }
}

fn section_label(text: &'static str) -> impl IntoElement + use<> {
    div()
        .px_2()
        .text_xs()
        .text_color(rgb(theme::MUTED2))
        .child(text)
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
        .when(selected, |row| row.bg(rgb(theme::ACTIVE)))
        .hover(|style| style.bg(rgb(theme::HOVER)))
        .cursor_pointer()
        .child(
            div()
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .size(px(18.0))
                .rounded_sm()
                .bg(rgb(theme::LINE2))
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
                .text_color(rgb(if selected { theme::TEXT } else { theme::TEXT4 }))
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
                .text_color(rgb(theme::MUTED))
                .child(SharedString::from(branch.to_owned()))
        }))
        .on_click(cx.listener(move |this, _, window, cx| {
            this.chrome_action(ChromeAction::SelectSpace(id.clone()), window, cx);
        }))
        .into_any_element()
}

/// Draws the terminal list.
fn terminals(
    terms: &[TrackedTerm],
    selected: Option<TermId>,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    div().flex().flex_col().gap_1().children(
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
        theme::GREEN
    } else {
        theme::MUTED3
    };
    div()
        .id(SharedString::from(format!("terminal-{id}")))
        .flex()
        .items_center()
        .gap_2()
        .px_2()
        .py_1()
        .rounded_md()
        .when(selected, |item| item.bg(rgb(theme::ACTIVE)))
        .hover(|style| style.bg(rgb(theme::HOVER)))
        .cursor_pointer()
        .child(div().size(px(7.0)).rounded_full().bg(rgb(dot)))
        .child(SharedString::from(model::terminal_title(&term.info)))
        .on_click(cx.listener(move |this, _, window, cx| this.show_terminal(id, window, cx)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn group(space: &str, states: &[Option<AgentState>]) -> AgentGroup {
        AgentGroup {
            space: Some(space.to_owned()),
            name: space.to_owned(),
            rows: states
                .iter()
                .zip(1..)
                .map(|(state, id)| AgentRow {
                    id,
                    name: format!("a{id}"),
                    state: *state,
                    engine: None,
                    detail: String::new(),
                })
                .collect(),
        }
    }

    #[test]
    fn rail_marks_blocked_over_done_and_ignores_the_rest() {
        let groups = [
            group("a", &[Some(AgentState::Done), Some(AgentState::Blocked)]),
            group("b", &[Some(AgentState::Working), Some(AgentState::Done)]),
            group("c", &[Some(AgentState::Working), None]),
        ];
        assert_eq!(rail_state(&groups, "a"), Some(AgentState::Blocked));
        assert_eq!(rail_state(&groups, "b"), Some(AgentState::Done));
        assert_eq!(rail_state(&groups, "c"), None);
        assert_eq!(rail_state(&groups, "missing"), None);
    }

    #[test]
    fn inbox_배지는_열린_항목이_있을_때만_보인다() {
        assert_eq!(inbox_badge(None), None);
        assert_eq!(inbox_badge(Some(0)), None);
        assert_eq!(inbox_badge(Some(7)).as_deref(), Some("7"));
        assert_eq!(inbox_badge(Some(120)).as_deref(), Some("99+"));
    }

    #[test]
    fn drag_width_stays_in_bounds() {
        assert!((drag_width(10.0) - MIN_WIDTH).abs() < f32::EPSILON);
        assert!((drag_width(300.0) - 300.0).abs() < f32::EPSILON);
        assert!((drag_width(9000.0) - MAX_WIDTH).abs() < f32::EPSILON);
    }
}
