//! Drawing of the Git panel.

use gpui::{
    AnyElement, Context, IntoElement, Render, SharedString, Stateful, Window, div, prelude::*, px,
    rgb,
};
use krill_protocol::git::{GitStatus, SequenceAction};

use super::{Diff, DiffState, Load, Panel, Pr, Tab, View};
use crate::git_panel::{self, Change, Changes, DiffLine};
use crate::text;
use crate::theme;

/// Most diff lines drawn; the daemon already bounds the patch size.
const MAX_DIFF_LINES: usize = 2000;

impl Render for Panel {
    fn render(&mut self, _: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let body = match self.tab {
            Tab::Git => self.render_git(cx),
            Tab::Files => self.render_files(cx),
            Tab::Tickets => self.render_tickets(cx),
            // The results scroll in their own list, which draws only the rows on screen.
            Tab::Search => self.render_search(cx),
            Tab::Wiki => self.render_wiki(cx),
        };
        let scrolls = !matches!(self.tab, Tab::Search | Tab::Wiki);
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(rgb(theme::PANEL))
            .text_sm()
            .child(self.render_tabs(cx))
            .child(
                div()
                    .id("panel-body")
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_h_0()
                    .when(scrolls, StatefulInteractiveElement::overflow_y_scroll)
                    .child(body),
            )
    }
}

impl Panel {
    fn render_git(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        match &self.status {
            Load::Idle => hint(text::panel::GIT_IDLE.get()),
            Load::Loading => hint(text::panel::LOADING_GIT.get()),
            Load::Outside => hint(text::panel::OUTSIDE_REPOSITORY.get()),
            Load::Failed(reason) => Self::render_failed(reason, cx),
            Load::Ready(status) => self.render_status(status, cx),
        }
    }

    fn render_failed(reason: &str, cx: &mut Context<'_, Self>) -> AnyElement {
        div()
            .p_3()
            .flex()
            .flex_col()
            .gap_2()
            .child(
                div()
                    .text_color(rgb(theme::RED_TEXT))
                    .child(text::panel::git_failed(reason)),
            )
            .child(
                button("git-retry", text::panel::RETRY.get(), theme::TEXT3)
                    .on_click(cx.listener(|this, _, _, cx| this.refresh(cx))),
            )
            .into_any_element()
    }

    fn render_status(&self, status: &GitStatus, cx: &mut Context<'_, Self>) -> AnyElement {
        let changes = Changes::of(status);
        div()
            .flex()
            .flex_col()
            .child(self.render_head(status, cx))
            .children(self.notice.as_ref().map(|notice| {
                div()
                    .px_3()
                    .py_1()
                    .text_xs()
                    .text_color(rgb(if notice.error {
                        theme::RED_TEXT
                    } else {
                        theme::GREEN
                    }))
                    .child(notice.text.clone())
            }))
            .children(
                self.incomplete
                    .then(|| note(text::panel::GIT_UNWATCHED.get())),
            )
            .children(self.render_checkout_menu(cx))
            .child(self.render_views(cx))
            .child(if self.view == View::History {
                self.render_history(cx)
            } else {
                self.render_changes(status, &changes, cx)
            })
            .into_any_element()
    }

    fn render_changes(
        &self,
        status: &GitStatus,
        changes: &Changes,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        div()
            .flex()
            .flex_col()
            .children(self.render_operation(status, changes, cx))
            .child(self.render_list("staged", text::panel::STAGED.get(), &changes.staged, cx))
            .child(self.render_list(
                "unstaged",
                text::panel::UNSTAGED.get(),
                &changes.unstaged,
                cx,
            ))
            .children(
                status
                    .truncated
                    .then(|| note(text::panel::TOO_MANY_CHANGES.get())),
            )
            .children(self.diff.as_ref().map(|diff| render_diff(diff, cx)))
            .child(self.render_commit(changes, cx))
            .child(self.render_pr(cx))
            .into_any_element()
    }

    fn render_head(&self, status: &GitStatus, cx: &mut Context<'_, Self>) -> AnyElement {
        let branch = status
            .branch
            .clone()
            .unwrap_or_else(|| text::panel::DETACHED_HEAD.get().to_owned());
        let counts = format!(
            "{}{}",
            if status.ahead > 0 {
                format!(" ↑{}", status.ahead)
            } else {
                String::new()
            },
            if status.behind > 0 {
                format!(" ↓{}", status.behind)
            } else {
                String::new()
            }
        );
        let pushing = self
            .job
            .as_ref()
            .is_some_and(|job| job.kind == krill_protocol::git::JobKind::Push);
        let push = status.branch.is_some().then(|| {
            let label = if pushing {
                text::panel::PUSHING.get().to_owned()
            } else if status.ahead > 0 {
                format!("Push {}", status.ahead)
            } else {
                "Push".to_owned()
            };
            button("git-push", label, theme::BLUE)
                .on_click(cx.listener(|this, _, _, cx| this.push(cx)))
        });
        div()
            .flex()
            .items_center()
            .gap_2()
            .px_3()
            .py_2()
            .border_b_1()
            .border_color(rgb(theme::LINE))
            .child(div().text_color(rgb(theme::PURPLE)).child("⎇"))
            .child(
                div()
                    .id("git-branch")
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .cursor_pointer()
                    .hover(|label| label.text_color(rgb(theme::BLUE)))
                    .child(format!("{branch} ▾"))
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.toggle_menu(super::history::Menu::Checkout, cx);
                    })),
            )
            .child(div().text_xs().text_color(rgb(theme::MUTED)).child(counts))
            .children(push)
            .child(
                button("git-refresh", "↻", theme::MUTED)
                    .on_click(cx.listener(|this, _, _, cx| this.refresh(cx))),
            )
            .into_any_element()
    }

    fn render_operation(
        &self,
        status: &GitStatus,
        changes: &Changes,
        cx: &mut Context<'_, Self>,
    ) -> Option<AnyElement> {
        if status.operation.is_none() && changes.conflicts.is_empty() {
            return None;
        }
        let title = status.operation.map_or_else(
            || text::panel::CONFLICT.get().to_owned(),
            |operation| text::panel::operation_stopped(git_panel::operation_name(operation)),
        );
        let actions = status.operation.map(|operation| {
            if !git_panel::can_sequence(operation) {
                return note(text::panel::FINISH_IN_TERMINAL.get()).into_any_element();
            }
            let abort = if self.confirm_abort {
                text::panel::ABORT_CONFIRM.get()
            } else {
                text::panel::ABORT.get()
            };
            div()
                .flex()
                .gap_1()
                .child(
                    button("git-continue", text::panel::CONTINUE.get(), theme::GREEN).on_click(
                        cx.listener(|this, _, _, cx| this.sequence(SequenceAction::Continue, cx)),
                    ),
                )
                .child(
                    button("git-skip", text::panel::SKIP.get(), theme::AMBER).on_click(
                        cx.listener(|this, _, _, cx| this.sequence(SequenceAction::Skip, cx)),
                    ),
                )
                .child(button("git-abort", abort, theme::RED_TEXT).on_click(
                    cx.listener(|this, _, _, cx| this.sequence(SequenceAction::Abort, cx)),
                ))
                .into_any_element()
        });
        Some(
            div()
                .m_2()
                .p_2()
                .flex()
                .flex_col()
                .gap_1()
                .rounded_md()
                .border_1()
                .border_color(rgb(theme::AMBER_LINE))
                .bg(rgb(theme::TAG_AMBER))
                .child(div().text_color(rgb(theme::AMBER)).child(title))
                .children(changes.conflicts.iter().map(|path| {
                    div()
                        .text_xs()
                        .text_color(rgb(theme::RED_TEXT))
                        .child(format!("U {path}"))
                }))
                .children(actions)
                .into_any_element(),
        )
    }

    fn render_list(
        &self,
        id: &'static str,
        title: &'static str,
        list: &[Change],
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let staged = id == "staged";
        let all = Changes::paths(list);
        let all_label = if staged {
            text::panel::UNSTAGE_ALL.get()
        } else {
            text::panel::STAGE_ALL.get()
        };
        let header = div()
            .flex()
            .items_center()
            .px_3()
            .pt_2()
            .pb_1()
            .text_xs()
            .text_color(rgb(theme::MUTED))
            .child(div().flex_1().child(format!("{title} {}", list.len())))
            .children((!list.is_empty()).then(|| {
                button(
                    SharedString::from(format!("{id}-all")),
                    all_label,
                    theme::TEXT4,
                )
                .on_click(cx.listener(move |this, _, _, cx| this.stage(all.clone(), !staged, cx)))
            }));
        div()
            .flex()
            .flex_col()
            .child(header)
            .children(
                list.iter()
                    .enumerate()
                    .map(|(index, change)| self.render_change(id, index, change, cx)),
            )
            .into_any_element()
    }

    fn render_change(
        &self,
        list: &'static str,
        index: usize,
        change: &Change,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let shown = self
            .diff
            .as_ref()
            .is_some_and(|diff| diff.file == change.path && diff.staged == change.staged);
        let (path, staged) = (change.path.clone(), change.staged);
        let file = path.clone();
        let label = match &change.from {
            Some(from) => format!("{from} → {}", change.path),
            None => change.path.clone(),
        };
        div()
            .id(SharedString::from(format!("{list}-{index}")))
            .flex()
            .items_center()
            .gap_2()
            .px_3()
            .py_0p5()
            .when(shown, |row| row.bg(rgb(theme::ACTIVE)))
            .hover(|row| row.bg(rgb(theme::HOVER)))
            .cursor_pointer()
            .child(
                div()
                    .id(SharedString::from(format!("{list}-check-{index}")))
                    .flex_none()
                    .text_color(rgb(theme::MUTED))
                    .child(if staged { "☑" } else { "☐" })
                    .on_click(cx.listener(move |this, _, _, cx| {
                        cx.stop_propagation();
                        this.stage(vec![path.clone()], !staged, cx);
                    })),
            )
            .child(
                div()
                    .flex_none()
                    .w(px(12.))
                    .text_color(rgb(git_panel::letter_color(change.letter)))
                    .child(change.letter.to_string()),
            )
            .child(div().flex_1().min_w_0().truncate().child(label))
            .on_click(cx.listener(move |this, _, _, cx| this.show_diff(file.clone(), staged, cx)))
            .into_any_element()
    }

    fn render_commit(&self, changes: &Changes, cx: &mut Context<'_, Self>) -> AnyElement {
        let running = self.job.as_ref().map(|job| match job.kind {
            krill_protocol::git::JobKind::Commit => text::panel::COMMITTING.get(),
            krill_protocol::git::JobKind::Push => text::panel::PUSHING.get(),
            krill_protocol::git::JobKind::PrCreate => text::panel::PR_CREATING.get(),
        });
        let disabled = changes.staged.is_empty() || running.is_some();
        let color = if disabled {
            theme::MUTED2
        } else {
            theme::GREEN
        };
        div()
            .flex()
            .flex_col()
            .gap_1()
            .px_3()
            .py_2()
            .border_t_1()
            .border_color(rgb(theme::LINE))
            .child(self.message.clone())
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_1()
                    .child(
                        button("git-commit", "Commit", color)
                            .on_click(cx.listener(|this, _, _, cx| this.commit(false, cx))),
                    )
                    .child(
                        button("git-commit-push", "Commit & push", color)
                            .on_click(cx.listener(|this, _, _, cx| this.commit(true, cx))),
                    )
                    .children(running.map(note)),
            )
            .into_any_element()
    }

    fn render_pr(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let content: AnyElement = match &self.pr {
            Pr::Unknown | Pr::Loading => note(text::panel::CHECKING_PR.get()).into_any_element(),
            Pr::Failed(reason) => note(text::panel::pr_failed(reason)).into_any_element(),
            Pr::Open(pr) => div()
                .flex()
                .gap_2()
                .child(
                    div()
                        .text_color(rgb(theme::BLUE))
                        .child(format!("#{}", pr.number)),
                )
                .child(div().flex_1().min_w_0().truncate().child(pr.title.clone()))
                .child(
                    div()
                        .text_xs()
                        .text_color(rgb(theme::MUTED))
                        .child(git_panel::pr_state(&pr.state, pr.draft)),
                )
                .into_any_element(),
            Pr::None if self.pr_form.is_some() => self.render_pr_form(cx),
            Pr::None => button("git-pr-new", "Create PR", theme::BLUE)
                .on_click(cx.listener(|this, _, window, cx| this.open_pr_form(window, cx)))
                .into_any_element(),
        };
        div()
            .px_3()
            .py_2()
            .border_t_1()
            .border_color(rgb(theme::LINE))
            .child(content)
            .into_any_element()
    }

    fn render_pr_form(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let Some(form) = &self.pr_form else {
            return div().into_any_element();
        };
        let draft = if form.draft {
            text::panel::DRAFT_ON.get()
        } else {
            text::panel::DRAFT_OFF.get()
        };
        div()
            .flex()
            .flex_col()
            .gap_1()
            .child(form.title.clone())
            .child(form.body.clone())
            .child(
                div()
                    .flex()
                    .gap_1()
                    .child(
                        button("git-pr-draft", draft, theme::TEXT4).on_click(cx.listener(
                            |this, _, _, cx| {
                                if let Some(form) = this.pr_form.as_mut() {
                                    form.draft = !form.draft;
                                }
                                cx.notify();
                            },
                        )),
                    )
                    .child(
                        button("git-pr-create", text::panel::CREATE.get(), theme::GREEN)
                            .on_click(cx.listener(|this, _, _, cx| this.create_pr(cx))),
                    )
                    .child(
                        button("git-pr-cancel", text::panel::CANCEL.get(), theme::MUTED).on_click(
                            cx.listener(|this, _, _, cx| {
                                this.pr_form = None;
                                cx.notify();
                            }),
                        ),
                    ),
            )
            .into_any_element()
    }
}

fn render_diff(diff: &Diff, cx: &mut Context<'_, Panel>) -> AnyElement {
    let side = if diff.staged {
        text::panel::STAGED.get()
    } else {
        text::panel::WORKING_TREE.get()
    };
    let head = div()
        .flex()
        .items_center()
        .px_2()
        .py_1()
        .text_xs()
        .text_color(rgb(theme::MUTED))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .child(format!("{} · {side}", diff.file)),
        )
        .child(
            button("git-diff-close", text::panel::CLOSE.get(), theme::MUTED).on_click(cx.listener(
                |this, _, _, cx| {
                    this.diff = None;
                    cx.notify();
                },
            )),
        );
    let body: AnyElement = match &diff.state {
        DiffState::Loading => note(text::panel::LOADING_DIFF.get()).into_any_element(),
        DiffState::Failed(reason) => note(text::panel::diff_failed(reason)).into_any_element(),
        DiffState::Ready(patch) if patch.binary => {
            note(text::panel::BINARY_FILE.get()).into_any_element()
        }
        DiffState::Ready(patch) if patch.text.is_empty() => {
            note(text::panel::NO_DIFF.get()).into_any_element()
        }
        DiffState::Ready(patch) => {
            let lines = patch.text.lines().take(MAX_DIFF_LINES).map(|line| {
                div()
                    .whitespace_nowrap()
                    .text_color(rgb(DiffLine::of(line).color()))
                    .child(if line.is_empty() {
                        " ".to_owned()
                    } else {
                        line.to_owned()
                    })
            });
            let cut = patch.truncated || patch.text.lines().count() > MAX_DIFF_LINES;
            div()
                .flex()
                .flex_col()
                .font_family(crate::terminal_view::mono_family())
                .text_xs()
                .children(lines)
                .children(cut.then(|| note(text::panel::TRUNCATED.get())))
                .into_any_element()
        }
    };
    div()
        .m_2()
        .rounded_md()
        .border_1()
        .border_color(rgb(theme::LINE2))
        .bg(rgb(theme::BG))
        .overflow_hidden()
        .child(head)
        .child(div().px_2().pb_2().child(body))
        .into_any_element()
}

pub(super) fn hint(text: &'static str) -> AnyElement {
    div()
        .p_3()
        .text_color(rgb(theme::MUTED))
        .child(text)
        .into_any_element()
}

pub(super) fn note(text: impl Into<SharedString>) -> gpui::Div {
    div()
        .px_3()
        .py_1()
        .text_xs()
        .text_color(rgb(theme::MUTED))
        .child(text.into())
}

pub(super) fn button(
    id: impl Into<gpui::ElementId>,
    label: impl Into<SharedString>,
    color: u32,
) -> Stateful<gpui::Div> {
    div()
        .id(id)
        .flex_none()
        .px_2()
        .py_0p5()
        .rounded_md()
        .text_xs()
        .text_color(rgb(color))
        .cursor_pointer()
        .hover(|button| button.bg(rgb(theme::HOVER)))
        .child(label.into())
}
