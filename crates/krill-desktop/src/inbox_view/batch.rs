//! Review of a wiki change batch: check the changes to apply, read their
//! diffs, and apply them or reject the whole batch.

use std::collections::BTreeSet;

use gpui::{AnyElement, Context, IntoElement, div, prelude::*, rgb};
use krill_client::ClientError;
use krill_protocol::errors;
use krill_protocol::wiki::{
    BatchApplyResult, BatchRejectResult, BatchShowResult, BatchStatus, Dismissed, WIKI_BATCH_APPLY,
    WIKI_BATCH_REJECT, WIKI_BATCH_SHOW,
};

use super::{InboxView, Look, Review, actions, banner, button, mark, note};
use crate::inbox::batch::{self, Change};
use crate::inbox::{self};
use crate::terminal_view::mono_family;
use crate::{text, theme};

/// State of a batch review.
pub(super) struct BatchReview {
    id: i64,
    /// Status of the last read.
    status: Option<BatchStatus>,
    /// Status reported by this review's own apply or reject, ahead of the next read.
    settled: Option<BatchStatus>,
    changes: Vec<Change>,
    dismiss: Vec<Dismissed>,
    /// Paths left out of the apply.
    excluded: BTreeSet<String>,
    /// Paths whose diff is shown.
    expanded: BTreeSet<String>,
    toggles: Toggles,
    reading: bool,
    read_error: Option<String>,
    action_error: Option<String>,
    sending: bool,
    result: Option<BatchApplyResult>,
}

/// Parts of a batch review the user opens and closes.
#[derive(Default)]
struct Toggles {
    /// Whether the dropped notes are listed.
    dismiss_open: bool,
    /// Whether the reject button asks once more.
    confirm_reject: bool,
}

impl BatchReview {
    pub(super) fn new(id: i64) -> Self {
        Self {
            id,
            status: None,
            settled: None,
            changes: Vec::new(),
            dismiss: Vec::new(),
            excluded: BTreeSet::new(),
            expanded: BTreeSet::new(),
            toggles: Toggles::default(),
            reading: false,
            read_error: None,
            action_error: None,
            sending: false,
            result: None,
        }
    }

    fn effective(&self) -> Option<BatchStatus> {
        self.settled.or(self.status)
    }

    fn pending(&self) -> bool {
        self.effective() == Some(BatchStatus::Pending)
    }

    fn can_act(&self) -> bool {
        self.pending() && !self.sending && !self.reading && self.read_error.is_none()
    }

    fn accept(&mut self, shown: BatchShowResult) {
        let first = self.status.is_none();
        self.status = Some(shown.status);
        self.changes = batch::changes(shown.changes);
        batch::retain_excluded(&self.changes, &mut self.excluded);
        if first && self.changes.len() <= 3 {
            self.expanded = self
                .changes
                .iter()
                .map(|change| change.path.clone())
                .collect();
        }
        self.dismiss = shown.dismiss;
        self.dismiss.truncate(batch::MAX_DISMISSED);
        if shown.status != BatchStatus::Pending {
            self.action_error = None;
            self.toggles.confirm_reject = false;
        }
    }
}

impl InboxView {
    fn batch_at(&mut self, run: u64) -> Option<&mut BatchReview> {
        match &mut self.open_at(run)?.review {
            Review::Batch(review) => Some(review),
            _ => None,
        }
    }

    /// The batch review on the right with its opening.
    fn open_batch(&mut self) -> Option<(u64, &mut BatchReview)> {
        let open = self.open.as_mut()?;
        match &mut open.review {
            Review::Batch(review) => Some((open.run, review)),
            _ => None,
        }
    }

    /// Reads the batch on the right.
    pub(super) fn load_batch(&mut self, cx: &mut Context<'_, Self>) {
        let Some((run, review)) = self.open_batch() else {
            return;
        };
        review.reading = true;
        review.read_error = None;
        let id = review.id;
        self.call(
            WIKI_BATCH_SHOW,
            serde_json::to_value(batch::show_params(id)),
            serde_json::from_value,
            cx,
            move |this, result: Result<BatchShowResult, ClientError>, cx| {
                let Some(review) = this.batch_at(run) else {
                    return;
                };
                review.reading = false;
                match result {
                    Ok(shown) => review.accept(shown),
                    Err(error) => review.read_error = Some(inbox::error_text(&error)),
                }
                cx.notify();
            },
        );
        cx.notify();
    }

    fn toggle_change(&mut self, path: &str, cx: &mut Context<'_, Self>) {
        if let Some((_, review)) = self.open_batch().filter(|(_, review)| review.can_act())
            && !review.excluded.remove(path)
        {
            let _added = review.excluded.insert(path.to_owned());
        }
        cx.notify();
    }

    fn toggle_diff(&mut self, path: &str, cx: &mut Context<'_, Self>) {
        if let Some((_, review)) = self.open_batch()
            && !review.expanded.remove(path)
        {
            let _added = review.expanded.insert(path.to_owned());
        }
        cx.notify();
    }

    fn toggle_dismiss(&mut self, cx: &mut Context<'_, Self>) {
        if let Some((_, review)) = self.open_batch() {
            review.toggles.dismiss_open = !review.toggles.dismiss_open;
        }
        cx.notify();
    }

    /// Applies the checked changes.
    fn apply_batch(&mut self, cx: &mut Context<'_, Self>) {
        let Some((run, review)) = self.open_batch() else {
            return;
        };
        if !review.can_act() || batch::included(&review.changes, &review.excluded) == 0 {
            return;
        }
        review.sending = true;
        review.action_error = None;
        let params = batch::apply_params(
            review.id,
            inbox::request_id(),
            &review.changes,
            &review.excluded,
        );
        self.call(
            WIKI_BATCH_APPLY,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<BatchApplyResult, ClientError>, cx| {
                this.batch_sent(run, result.map(Some), cx);
            },
        );
        cx.notify();
    }

    /// Rejects the whole batch; the first press asks once more.
    fn reject_batch(&mut self, cx: &mut Context<'_, Self>) {
        let Some((run, review)) = self.open_batch() else {
            return;
        };
        if !review.can_act() {
            return;
        }
        if !review.toggles.confirm_reject {
            review.toggles.confirm_reject = true;
            cx.notify();
            return;
        }
        review.toggles.confirm_reject = false;
        review.sending = true;
        review.action_error = None;
        let params = batch::reject_params(review.id, inbox::request_id());
        self.call(
            WIKI_BATCH_REJECT,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<BatchRejectResult, ClientError>, cx| {
                this.batch_sent(run, result.map(|_| None), cx);
            },
        );
        cx.notify();
    }

    fn cancel_reject(&mut self, cx: &mut Context<'_, Self>) {
        if let Some((_, review)) = self.open_batch() {
            review.toggles.confirm_reject = false;
        }
        cx.notify();
    }

    /// Takes the answer of an apply (`Some`) or a reject (`None`) and reads the batch again.
    fn batch_sent(
        &mut self,
        run: u64,
        result: Result<Option<BatchApplyResult>, ClientError>,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(review) = self.batch_at(run) else {
            return;
        };
        review.sending = false;
        let reread = match result {
            Ok(applied) => {
                review.settled = Some(
                    applied
                        .as_ref()
                        .map_or(BatchStatus::Rejected, |result| result.status),
                );
                review.result = applied;
                true
            }
            Err(error) => {
                review.action_error = Some(inbox::error_text(&error));
                inbox::error_code(&error) == Some(errors::WIKI_BATCH_CLOSED)
            }
        };
        if reread {
            self.load_batch(cx);
            self.reload_item(cx);
        }
        cx.notify();
    }

    /// Draws the batch review and its actions.
    pub(super) fn render_batch(
        review: &BatchReview,
        cx: &mut Context<'_, Self>,
    ) -> (Vec<AnyElement>, Option<AnyElement>) {
        let mut body = Vec::new();
        let mut lines: Vec<(String, u32)> = review.effective().map_or_else(Vec::new, |status| {
            batch::messages(
                status,
                review.result.as_ref(),
                &review.changes,
                &review.excluded,
            )
            .into_iter()
            .map(|line| (line, theme::TEXT2))
            .collect()
        });
        for error in [&review.read_error, &review.action_error]
            .into_iter()
            .flatten()
        {
            lines.push((text::inbox::failed(error), theme::RED_TEXT));
        }
        body.extend(banner(lines));
        if review.read_error.is_some() {
            body.push(
                button(
                    "inbox-batch-retry",
                    text::inbox::RETRY.get(),
                    Look::Secondary,
                    true,
                )
                .on_click(cx.listener(|this, _, _, cx| this.load_batch(cx)))
                .into_any_element(),
            );
        }
        if review.status.is_none() && review.reading {
            body.push(note(text::inbox::BATCH_LOADING.get(), theme::MUTED));
        }
        for (index, change) in review.changes.iter().enumerate() {
            body.push(render_change(index, change, review, cx));
        }
        if !review.dismiss.is_empty() {
            body.push(render_dismiss(review, cx));
        }
        (body, review.pending().then(|| batch_actions(review, cx)))
    }
}

fn batch_actions(review: &BatchReview, cx: &mut Context<'_, InboxView>) -> AnyElement {
    let enabled = review.can_act();
    if review.toggles.confirm_reject {
        return actions(
            vec![text::inbox::BATCH_REJECT_CONFIRM.get().to_owned()],
            vec![
                button(
                    "inbox-batch-cancel",
                    text::inbox::CANCEL.get(),
                    Look::Secondary,
                    true,
                )
                .on_click(cx.listener(|this, _, _, cx| this.cancel_reject(cx)))
                .into_any_element(),
                button(
                    "inbox-batch-reject-yes",
                    text::inbox::BATCH_REJECT.get(),
                    Look::Primary,
                    enabled,
                )
                .when(enabled, |button| {
                    button.on_click(cx.listener(|this, _, _, cx| this.reject_batch(cx)))
                })
                .into_any_element(),
            ],
        );
    }
    let included = batch::included(&review.changes, &review.excluded);
    let apply = enabled && included > 0;
    actions(
        Vec::new(),
        vec![
            button(
                "inbox-batch-reject",
                text::inbox::BATCH_REJECT.get(),
                Look::Secondary,
                enabled,
            )
            .when(enabled, |button| {
                button.on_click(cx.listener(|this, _, _, cx| this.reject_batch(cx)))
            })
            .into_any_element(),
            button(
                "inbox-batch-apply",
                text::inbox::batch_apply(included),
                Look::Primary,
                apply,
            )
            .when(apply, |button| {
                button.on_click(cx.listener(|this, _, _, cx| this.apply_batch(cx)))
            })
            .into_any_element(),
        ],
    )
}

fn render_change(
    index: usize,
    change: &Change,
    review: &BatchReview,
    cx: &mut Context<'_, InboxView>,
) -> AnyElement {
    let pending = review.pending();
    let checked = !review.excluded.contains(&change.path);
    let open = review.expanded.contains(&change.path);
    let (toggle_path, diff_path) = (change.path.clone(), change.path.clone());
    let outcome = (!pending)
        .then(|| batch::decision_label(change.decision))
        .flatten();
    let head = div()
        .id(("inbox-change", index))
        .flex()
        .items_center()
        .gap_2()
        .when(pending, |head| head.child(mark(checked, false)))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .text_color(rgb(theme::TEXT))
                .child(change.path.clone()),
        )
        .child(
            div()
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .child(batch::op_label(change.op)),
        )
        .children(outcome.map(|words| div().text_xs().text_color(rgb(theme::AMBER)).child(words)))
        .when(pending && review.can_act(), |head| {
            head.cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| this.toggle_change(&toggle_path, cx)))
        });
    let diff_label = if open {
        text::inbox::HIDE_DIFF.get()
    } else {
        text::inbox::SHOW_DIFF.get()
    };
    div()
        .flex()
        .flex_col()
        .gap_1()
        .pt_2()
        .border_t_1()
        .border_color(rgb(theme::LINE))
        .child(head)
        .when(!change.reason.is_empty(), |column| {
            column.child(
                div()
                    .text_color(rgb(theme::TEXT3))
                    .child(change.reason.clone()),
            )
        })
        .child(
            div()
                .id(("inbox-diff-toggle", index))
                .text_xs()
                .text_color(rgb(theme::BLUE))
                .cursor_pointer()
                .child(diff_label)
                .on_click(cx.listener(move |this, _, _, cx| this.toggle_diff(&diff_path, cx))),
        )
        .when(open, |column| column.child(render_diff(change)))
        .into_any_element()
}

fn render_diff(change: &Change) -> AnyElement {
    if change.diff.lines.is_empty() && !change.diff.cut {
        return note(text::inbox::NO_DIFF.get(), theme::MUTED);
    }
    let lines = change.diff.lines.iter().map(|(line, kind)| {
        div()
            .whitespace_nowrap()
            .text_color(rgb(kind.color()))
            .child(if line.is_empty() {
                " ".to_owned()
            } else {
                line.clone()
            })
    });
    div()
        .flex()
        .flex_col()
        .p_2()
        .rounded_md()
        .border_1()
        .border_color(rgb(theme::LINE2))
        .bg(rgb(theme::PANEL))
        .overflow_hidden()
        .font_family(mono_family())
        .text_xs()
        .children(lines)
        .children(change.diff.cut.then(|| {
            div()
                .text_color(rgb(theme::AMBER))
                .child(text::inbox::DIFF_CUT.get())
        }))
        .into_any_element()
}

fn render_dismiss(review: &BatchReview, cx: &mut Context<'_, InboxView>) -> AnyElement {
    div()
        .flex()
        .flex_col()
        .gap_1()
        .pt_2()
        .border_t_1()
        .border_color(rgb(theme::LINE))
        .child(
            div()
                .id("inbox-dismiss")
                .text_color(rgb(theme::TEXT3))
                .cursor_pointer()
                .child(format!(
                    "{} {}",
                    if review.toggles.dismiss_open {
                        "▾"
                    } else {
                        "▸"
                    },
                    text::inbox::batch_dismiss(review.dismiss.len())
                ))
                .on_click(cx.listener(|this, _, _, cx| this.toggle_dismiss(cx))),
        )
        .when(review.toggles.dismiss_open, |column| {
            column.children(review.dismiss.iter().map(|material| {
                div()
                    .pl_4()
                    .text_xs()
                    .text_color(rgb(theme::MUTED))
                    .child(material.first_line.clone())
            }))
        })
        .into_any_element()
}
