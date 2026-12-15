//! Drawing of the commit history, the commit details, and the branch menus.

use gpui::{AnyElement, Context, IntoElement, SharedString, div, prelude::*, px, rgb};
use krill_protocol::git::{GitCommit, GitShow};

use super::history::{Detail, Listing, Menu, Pick, Selected};
use super::view::{button, note};
use super::{Panel, View};
use crate::git_graph::GraphRow;
use crate::git_panel::{self, DiffLine};
use crate::terminal_view::mono_family;
use crate::text;
use crate::theme;

/// Most patch lines drawn under a commit.
const MAX_PATCH_LINES: usize = 600;

impl Panel {
    /// The switch between the changes and the history.
    pub(super) fn render_views(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let tab = |id: &'static str, label: &'static str, view: View| {
            let active = self.view == view;
            div()
                .id(id)
                .px_2()
                .py_0p5()
                .rounded_md()
                .text_xs()
                .cursor_pointer()
                .text_color(rgb(if active { theme::TEXT } else { theme::MUTED }))
                .when(active, |tab| tab.bg(rgb(theme::ACTIVE)))
                .hover(|tab| tab.bg(rgb(theme::HOVER)))
                .child(label)
                .on_click(cx.listener(move |this, _, _, cx| this.show(view, cx)))
        };
        div()
            .flex()
            .gap_1()
            .px_2()
            .py_1()
            .border_b_1()
            .border_color(rgb(theme::LINE))
            .child(tab(
                "git-view-changes",
                text::panel::VIEW_CHANGES.get(),
                View::Changes,
            ))
            .child(tab(
                "git-view-history",
                text::panel::VIEW_HISTORY.get(),
                View::History,
            ))
            .into_any_element()
    }

    /// The branch switch menu under the header.
    pub(super) fn render_checkout_menu(&self, cx: &mut Context<'_, Self>) -> Option<AnyElement> {
        if self.history.menu != Menu::Checkout {
            return None;
        }
        let Some(branches) = &self.history.branches else {
            return Some(note(text::panel::LOADING_BRANCHES.get()).into_any_element());
        };
        let rows: Vec<AnyElement> = git_panel::branch_choices(branches)
            .into_iter()
            .enumerate()
            .map(|(index, choice)| checkout_row(index, choice, cx))
            .collect();
        Some(menu_box().children(rows).into_any_element())
    }

    /// The history list with its branch selector.
    pub(super) fn render_history(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let shown = self
            .history
            .rev
            .as_deref()
            .map_or(text::panel::CURRENT_BRANCH.get(), |rev| {
                rev.trim_start_matches("refs/heads/")
                    .trim_start_matches("refs/remotes/")
            })
            .to_owned();
        let selector = div()
            .flex()
            .items_center()
            .px_3()
            .py_1()
            .text_xs()
            .text_color(rgb(theme::MUTED))
            .child(div().flex_1().child(text::panel::VIEWED_BRANCH.get()))
            .child(
                button("git-rev", format!("{shown} ▾"), theme::TEXT3)
                    .on_click(cx.listener(|this, _, _, cx| this.toggle_menu(Menu::Rev, cx))),
            );
        let width = self
            .history
            .rows
            .iter()
            .map(GraphRow::width)
            .max()
            .unwrap_or(1);
        let rows = self
            .history
            .commits
            .iter()
            .zip(&self.history.rows)
            .enumerate()
            .map(|(index, (commit, row))| self.render_commit_row(index, commit, row, width, cx))
            .collect::<Vec<_>>();
        div()
            .flex()
            .flex_col()
            .child(selector)
            .children(self.render_rev_menu(cx))
            .children(rows)
            .child(self.render_listing(cx))
            .into_any_element()
    }

    fn render_rev_menu(&self, cx: &mut Context<'_, Self>) -> Option<AnyElement> {
        if self.history.menu != Menu::Rev {
            return None;
        }
        let branches = self.history.branches.as_ref()?;
        let mut revs = vec![(text::panel::CURRENT_BRANCH.get().to_owned(), None)];
        revs.extend(branches.local.iter().map(|branch| {
            (
                branch.name.clone(),
                Some(format!("refs/heads/{}", branch.name)),
            )
        }));
        revs.extend(
            branches
                .remote
                .iter()
                .filter(|name| !name.ends_with("/HEAD"))
                .map(|name| (name.clone(), Some(format!("refs/remotes/{name}")))),
        );
        let rows = revs.into_iter().enumerate().map(|(index, (label, rev))| {
            div()
                .id(SharedString::from(format!("rev-{index}")))
                .px_3()
                .py_0p5()
                .cursor_pointer()
                .hover(|row| row.bg(rgb(theme::HOVER)))
                .child(label)
                .on_click(cx.listener(move |this, _, _, cx| this.show_rev(rev.clone(), cx)))
        });
        Some(menu_box().children(rows).into_any_element())
    }

    fn render_listing(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        match &self.history.state {
            Listing::Loading => note(text::panel::LOADING_HISTORY.get()).into_any_element(),
            Listing::More => note(text::panel::LOADING_MORE.get()).into_any_element(),
            Listing::Failed(reason) => note(text::panel::history_failed(reason))
                .text_color(rgb(theme::RED_TEXT))
                .into_any_element(),
            Listing::Ready { more: true } => div()
                .px_3()
                .py_1()
                .child(
                    button("git-log-more", text::panel::SHOW_MORE.get(), theme::TEXT3)
                        .on_click(cx.listener(|this, _, _, cx| this.load_page(cx))),
                )
                .into_any_element(),
            Listing::Ready { more: false } if self.history.commits.is_empty() => {
                note(text::panel::NO_COMMITS.get()).into_any_element()
            }
            Listing::Ready { more: false } => div().into_any_element(),
        }
    }

    fn render_commit_row(
        &self,
        index: usize,
        commit: &GitCommit,
        row: &GraphRow,
        width: usize,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let open = self
            .history
            .selected
            .as_ref()
            .filter(|selected| selected.hash == commit.hash);
        let hash = commit.hash.clone();
        let glyphs = format!("{:<width$}", row.glyphs(commit.parents.len() > 1));
        let line = div()
            .id(SharedString::from(format!("commit-{index}")))
            .flex()
            .items_center()
            .gap_2()
            .px_3()
            .cursor_pointer()
            .when(open.is_some(), |line| line.bg(rgb(theme::ACTIVE)))
            .hover(|line| line.bg(rgb(theme::HOVER)))
            .child(
                div()
                    .flex_none()
                    .font_family(mono_family())
                    .text_color(rgb(theme::PURPLE))
                    .whitespace_nowrap()
                    .child(glyphs),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .child(commit.subject.clone()),
            )
            .child(
                div()
                    .flex_none()
                    .font_family(mono_family())
                    .text_xs()
                    .text_color(rgb(theme::MUTED))
                    .child(commit.short.clone()),
            )
            .on_click(cx.listener(move |this, _, _, cx| this.select_commit(hash.clone(), cx)));
        div()
            .flex()
            .flex_col()
            .child(line)
            .children(open.map(|selected| self.render_detail(selected, cx)))
            .into_any_element()
    }

    fn render_detail(&self, selected: &Selected, cx: &mut Context<'_, Self>) -> AnyElement {
        let body: AnyElement = match &selected.detail {
            Detail::Loading => note(text::panel::LOADING_COMMIT.get()).into_any_element(),
            Detail::Failed(reason) => note(text::panel::commit_failed(reason)).into_any_element(),
            Detail::Ready(show) => render_show(show),
        };
        div()
            .mx_2()
            .mb_2()
            .rounded_md()
            .border_1()
            .border_color(rgb(theme::LINE2))
            .bg(rgb(theme::BG))
            .overflow_hidden()
            .child(self.render_actions(selected, cx))
            .child(body)
            .into_any_element()
    }

    fn render_actions(&self, selected: &Selected, cx: &mut Context<'_, Self>) -> AnyElement {
        // A commit of the checked-out branch can be reverted; one of another branch picked over.
        let pick = if self.history.rev.is_none() {
            Pick::Revert
        } else {
            Pick::CherryPick
        };
        let branch = match &self.status {
            super::Load::Ready(status) => status.branch.clone().unwrap_or_default(),
            _ => String::new(),
        };
        let label = if selected.confirm == Some(pick) {
            text::panel::confirm_pick(&branch, pick.label())
        } else {
            pick.label().to_owned()
        };
        let field = selected.new_branch.as_ref().map(|(field, _)| field.clone());
        div()
            .flex()
            .flex_col()
            .gap_1()
            .p_2()
            .border_b_1()
            .border_color(rgb(theme::LINE))
            .child(
                div()
                    .flex()
                    .gap_1()
                    .child(
                        button("git-pick", label, theme::AMBER)
                            .on_click(cx.listener(move |this, _, _, cx| this.pick(pick, cx))),
                    )
                    .child(
                        button(
                            "git-branch-here",
                            text::panel::BRANCH_HERE.get(),
                            theme::GREEN,
                        )
                        .on_click(
                            cx.listener(|this, _, window, cx| this.open_new_branch(window, cx)),
                        ),
                    ),
            )
            .children(field)
            .into_any_element()
    }
}

fn render_show(show: &GitShow) -> AnyElement {
    let lines = show.patch.lines().take(MAX_PATCH_LINES).map(|line| {
        div()
            .whitespace_nowrap()
            .text_color(rgb(DiffLine::of(line).color()))
            .child(if line.is_empty() {
                " ".to_owned()
            } else {
                line.to_owned()
            })
    });
    let cut = show.truncated || show.patch.lines().count() > MAX_PATCH_LINES;
    div()
        .flex()
        .flex_col()
        .gap_1()
        .p_2()
        .child(
            div()
                .text_color(rgb(theme::TEXT))
                .child(show.commit.subject.clone()),
        )
        .child(
            div()
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .child(format!("{} · {}", show.commit.short, show.commit.author)),
        )
        .children((!show.body.trim().is_empty()).then(|| {
            div()
                .text_xs()
                .text_color(rgb(theme::TEXT3))
                .child(show.body.trim().to_owned())
        }))
        .child(
            div()
                .flex()
                .flex_col()
                .font_family(mono_family())
                .text_xs()
                .children(lines)
                .children(cut.then(|| note(text::panel::TRUNCATED.get()))),
        )
        .into_any_element()
}

fn checkout_row(
    index: usize,
    choice: git_panel::BranchChoice,
    cx: &mut Context<'_, Panel>,
) -> AnyElement {
    let enabled = choice.blocked.is_none();
    let name = choice.name;
    let switch = cx.listener(move |this, _, _, cx| this.checkout(name.clone(), false, None, cx));
    div()
        .id(SharedString::from(format!("checkout-{index}")))
        .flex()
        .gap_2()
        .px_3()
        .py_0p5()
        .text_color(rgb(if enabled { theme::TEXT2 } else { theme::MUTED2 }))
        .when(enabled, |row| {
            row.cursor_pointer()
                .hover(|row| row.bg(rgb(theme::HOVER)))
                .on_click(switch)
        })
        .child(div().flex_1().min_w_0().truncate().child(choice.label))
        .children(choice.blocked.map(|why| {
            div()
                .flex_none()
                .max_w(px(160.))
                .truncate()
                .text_xs()
                .child(why)
        }))
        .into_any_element()
}

fn menu_box() -> gpui::Div {
    div()
        .mx_2()
        .mb_1()
        .py_1()
        .flex()
        .flex_col()
        .rounded_md()
        .border_1()
        .border_color(rgb(theme::LINE3))
        .bg(rgb(theme::MENU))
        .text_sm()
}
