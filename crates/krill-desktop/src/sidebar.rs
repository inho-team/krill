//! Sidebar with two tabs: agents grouped by space, and spaces with their worktrees.

use std::collections::HashSet;

use gpui::{AnyElement, Context, IntoElement, SharedString, div, prelude::*, px, rgb};
use krill_client::watch::TrackedTerm;
use krill_protocol::api::TermId;
use krill_protocol::layout::Space;

use crate::agents::{self, AgentGroup, AgentRow};
use crate::model;
use crate::tab_row::ChromeAction;
use crate::theme;
use crate::workspace::Workspace;

/// Sidebar width in pixels.
pub const WIDTH: f32 = 248.0;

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
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    let agent_count = state.groups.iter().map(|group| group.rows.len()).sum();
    let header = header(state.tab, agent_count, state.spaces.spaces.len(), cx);
    let body: AnyElement = match state.tab {
        SidebarTab::Agents => agent_list(&state.groups, state.collapsed, state.selected, cx),
        SidebarTab::Spaces => space_list(state, cx),
    };
    div()
        .flex()
        .flex_col()
        .w(px(WIDTH))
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
}

fn header(
    tab: SidebarTab,
    agents: usize,
    spaces: usize,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement + use<> {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap_4()
        .h(px(40.0))
        .px_4()
        .border_b_1()
        .border_color(rgb(theme::LINE))
        .child(tab_button(SidebarTab::Agents, "에이전트", agents, tab, cx))
        .child(tab_button(SidebarTab::Spaces, "공간", spaces, tab, cx))
        .child(div().flex_1())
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
        )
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
        return hint("실행 중인 에이전트가 없습니다.").into_any_element();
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
                        .text_color(rgb(
                            if row.state == Some(krill_protocol::api::AgentState::Blocked) {
                                theme::RED_TEXT
                            } else {
                                theme::MUTED
                            },
                        ))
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
        .child(section_label("터미널"))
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
            .child(SharedString::from(format!("{repo} 워크트리")))
            .into_any_element(),
    ];
    if rows.is_empty() {
        items.push(
            div()
                .pl(px(30.0))
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .child("관리 워크트리가 없습니다.")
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
        .chain(row.bound.then(|| "공간 있음".to_owned()))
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
