//! The plain detail of an item: references, body, and the done button, or the
//! keep and revert buttons of a rejected replica edit (`wiki.edit_resolve`).

use gpui::{AnyElement, Context, IntoElement, div, prelude::*, rgb};
use krill_client::ClientError;
use krill_protocol::bots::INBOX_DONE;
use krill_protocol::wiki::{EditResolveChoice, EditResolveParams, WIKI_EDIT_RESOLVE};
use serde_json::Value;

use super::{InboxView, Look, Open, Review, actions, button, note};
use crate::inbox::{self, Detail};
use crate::{text, theme};

/// State of the plain detail.
#[derive(Default)]
pub(super) struct Summary {
    /// Whether a done or resolve request runs.
    busy: bool,
    /// Why the last action failed.
    error: Option<String>,
    /// Whether the revert button asks once more.
    confirm_revert: bool,
    /// What the last action did.
    done: Option<&'static str>,
}

impl Summary {
    /// What the last action did, if anything.
    pub(super) fn said(&self) -> Option<&'static str> {
        self.done
    }

    /// Shows what an earlier action did.
    pub(super) fn say(&mut self, words: Option<&'static str>) {
        self.done = words;
    }
}

/// Parameters of `wiki.edit_resolve` for edit `id`.
#[must_use]
pub(super) fn resolve_params(id: String, revert: bool) -> EditResolveParams {
    EditResolveParams {
        id,
        choice: if revert {
            EditResolveChoice::Revert
        } else {
            EditResolveChoice::Keep
        },
        caller: None,
    }
}

/// What resolving an edit did.
fn edit_outcome(revert: bool) -> &'static str {
    if revert {
        text::inbox::EDIT_REVERTED.get()
    } else {
        text::inbox::EDIT_KEPT.get()
    }
}

impl InboxView {
    fn summary_at(&mut self, run: u64) -> Option<&mut Summary> {
        match &mut self.open_at(run)?.review {
            Review::Summary(summary) => Some(summary),
            _ => None,
        }
    }

    /// Starts an action of the plain detail unless one runs; returns its opening.
    fn begin_summary(&mut self) -> Option<u64> {
        let open = self.open.as_mut()?;
        let Review::Summary(summary) = &mut open.review else {
            return None;
        };
        if summary.busy {
            return None;
        }
        summary.busy = true;
        summary.error = None;
        summary.confirm_revert = false;
        Some(open.run)
    }

    /// Marks the item on the right done.
    fn mark_done(&mut self, cx: &mut Context<'_, Self>) {
        let Some(id) = self.selected() else {
            return;
        };
        let Some(run) = self.begin_summary() else {
            return;
        };
        self.call(
            INBOX_DONE,
            serde_json::to_value(inbox::item_params(id, inbox::request_id())),
            Ok,
            cx,
            move |this, result: Result<Value, ClientError>, cx| {
                let result = result
                    .map_err(|error| inbox::error_text(&error))
                    .and_then(|reply| inbox::parse_item(&reply));
                let Some(summary) = this.summary_at(run) else {
                    return;
                };
                summary.busy = false;
                match result {
                    Ok(item) => this.set_item(item, cx),
                    Err(reason) => summary.error = Some(reason),
                }
                this.reload_list(cx);
                cx.notify();
            },
        );
        cx.notify();
    }

    /// Keeps or reverts the replica edit of the item; reverting asks once more first.
    fn resolve_edit(&mut self, revert: bool, cx: &mut Context<'_, Self>) {
        let Some(Detail::WikiEdit(edit)) = self.open.as_ref().map(|open| open.detail.clone())
        else {
            return;
        };
        if revert
            && let Some(Review::Summary(summary)) = self.open.as_mut().map(|open| &mut open.review)
            && !summary.confirm_revert
        {
            summary.confirm_revert = true;
            cx.notify();
            return;
        }
        let Some(run) = self.begin_summary() else {
            return;
        };
        self.call(
            WIKI_EDIT_RESOLVE,
            serde_json::to_value(resolve_params(edit, revert)),
            Ok,
            cx,
            move |this, result: Result<Value, ClientError>, cx| {
                let Some(summary) = this.summary_at(run) else {
                    return;
                };
                summary.busy = false;
                match result {
                    Ok(_) => {
                        summary.done = Some(edit_outcome(revert));
                        this.reload_item(cx);
                    }
                    Err(error) => summary.error = Some(inbox::error_text(&error)),
                }
                cx.notify();
            },
        );
        cx.notify();
    }

    fn cancel_revert(&mut self, cx: &mut Context<'_, Self>) {
        if let Some(Review::Summary(summary)) = self.open.as_mut().map(|open| &mut open.review) {
            summary.confirm_revert = false;
        }
        cx.notify();
    }

    /// Draws the plain detail and its actions.
    pub(super) fn render_summary(
        open: &Open,
        state: &Summary,
        cx: &mut Context<'_, Self>,
    ) -> (Vec<AnyElement>, Option<AnyElement>) {
        let Some(item) = &open.item else {
            return (
                vec![note(text::inbox::ITEM_LOADING.get(), theme::MUTED)],
                None,
            );
        };
        let mut body = Vec::new();
        let refs = item.references();
        if !refs.is_empty() {
            body.push(note(refs.join(" · "), theme::MUTED));
        }
        if !item.body.is_empty() {
            body.push(
                div()
                    .py_2()
                    .whitespace_normal()
                    .text_color(rgb(theme::TEXT2))
                    .child(item.body.clone())
                    .into_any_element(),
            );
        }
        if item.is_done() {
            body.push(note(text::inbox::DONE_MARK.get(), theme::GREEN));
        } else if item.needs_review() && item.wiki_edit_id.is_none() {
            body.push(note(text::inbox::NEEDS_REVIEW.get(), theme::AMBER));
        }
        body.extend(state.done.map(|words| note(words, theme::GREEN)));
        body.extend(
            state
                .error
                .as_ref()
                .map(|reason| note(text::inbox::failed(reason), theme::RED_TEXT)),
        );
        let bar = match &open.detail {
            Detail::WikiEdit(_) => Some(Self::edit_actions(state, cx)),
            Detail::Summary { done: true } => Some(actions(
                Vec::new(),
                vec![
                    button(
                        "inbox-done",
                        text::inbox::DONE.get(),
                        Look::Primary,
                        !state.busy,
                    )
                    .when(!state.busy, |button| {
                        button.on_click(cx.listener(|this, _, _, cx| this.mark_done(cx)))
                    })
                    .into_any_element(),
                ],
            )),
            _ => None,
        };
        (body, bar)
    }

    fn edit_actions(state: &Summary, cx: &mut Context<'_, Self>) -> AnyElement {
        let enabled = !state.busy;
        if state.confirm_revert {
            return actions(
                vec![text::inbox::EDIT_REVERT_CONFIRM.get().to_owned()],
                vec![
                    button(
                        "inbox-edit-cancel",
                        text::inbox::CANCEL.get(),
                        Look::Secondary,
                        enabled,
                    )
                    .on_click(cx.listener(|this, _, _, cx| this.cancel_revert(cx)))
                    .into_any_element(),
                    button(
                        "inbox-edit-revert-yes",
                        text::inbox::EDIT_REVERT.get(),
                        Look::Primary,
                        enabled,
                    )
                    .when(enabled, |button| {
                        button.on_click(cx.listener(|this, _, _, cx| this.resolve_edit(true, cx)))
                    })
                    .into_any_element(),
                ],
            );
        }
        actions(
            Vec::new(),
            vec![
                button(
                    "inbox-edit-revert",
                    text::inbox::EDIT_REVERT.get(),
                    Look::Secondary,
                    enabled,
                )
                .when(enabled, |button| {
                    button.on_click(cx.listener(|this, _, _, cx| this.resolve_edit(true, cx)))
                })
                .into_any_element(),
                button(
                    "inbox-edit-keep",
                    text::inbox::EDIT_KEEP.get(),
                    Look::Primary,
                    enabled,
                )
                .when(enabled, |button| {
                    button.on_click(cx.listener(|this, _, _, cx| this.resolve_edit(false, cx)))
                })
                .into_any_element(),
            ],
        )
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn 사본_편집_해결_인자는_고른_쪽을_보낸다() {
        assert_eq!(
            serde_json::to_value(resolve_params("12".into(), true)).unwrap(),
            json!({"id": "12", "choice": "revert"})
        );
        assert_eq!(
            serde_json::to_value(resolve_params("12".into(), false)).unwrap(),
            json!({"id": "12", "choice": "keep"})
        );
    }
}
