//! Review of bot memory proposals: approve or reject each, then send the picks.
//! A broken memory file item shows why the file cannot be edited.

use std::collections::BTreeMap;

use gpui::{AnyElement, Context, FontWeight, IntoElement, div, prelude::*, rgb};
use krill_client::{Client, ClientError};
use krill_protocol::bots::{
    BOT_LIST, BOT_MEMORY_DECIDE, BOT_MEMORY_SHOW, BotListResult, MemoryDecideResult,
    MemoryShowResult, WireDecision, WireProposal, WireProposalStatus,
};

use super::{CALL_TIMEOUT, InboxView, Look, Review, Sending, actions, banner, button, note};
use crate::inbox::memory::{self, Group};
use crate::inbox::{self};
use crate::{text, theme};

/// State of a memory review.
pub(super) struct MemoryReview {
    /// The one bot whose broken file the item reports; `None` reviews every bot.
    only: Option<String>,
    groups: Vec<Group>,
    loaded: bool,
    reading: bool,
    read_error: Option<String>,
    send_error: Option<String>,
    picks: BTreeMap<i64, WireDecision>,
    send: Sending,
}

impl MemoryReview {
    pub(super) fn new(only: Option<String>) -> Self {
        Self {
            only,
            groups: Vec::new(),
            loaded: false,
            reading: false,
            read_error: None,
            send_error: None,
            picks: BTreeMap::new(),
            send: Sending::default(),
        }
    }

    fn can_edit(&self) -> bool {
        !self.send.running && !self.reading && self.read_error.is_none()
    }
}

/// Reads the memory of `only`, or of every live bot; runs on the background executor.
fn read_groups(client: &Client, only: Option<String>) -> Result<Vec<Group>, ClientError> {
    let bots = if let Some(bot) = only {
        vec![bot]
    } else {
        let listed: BotListResult =
            client.call_with_timeout(BOT_LIST, &memory::bots_params(), CALL_TIMEOUT)?;
        listed
            .bots
            .into_iter()
            .filter(|bot| bot.archived_at.is_none())
            .map(|bot| bot.name)
            .collect()
    };
    bots.into_iter()
        .map(|bot| {
            let params = memory::show_params(&bot, inbox::request_id());
            let shown: MemoryShowResult =
                client.call_with_timeout(BOT_MEMORY_SHOW, &params, CALL_TIMEOUT)?;
            Ok(Group {
                bot,
                broken: shown.broken,
                proposals: shown.pending,
            })
        })
        .collect()
}

impl InboxView {
    fn memory_at(&mut self, run: u64) -> Option<&mut MemoryReview> {
        match &mut self.open_at(run)?.review {
            Review::Memory(review) => Some(review),
            _ => None,
        }
    }

    fn open_memory(&mut self) -> Option<(u64, &mut MemoryReview)> {
        let open = self.open.as_mut()?;
        match &mut open.review {
            Review::Memory(review) => Some((open.run, review)),
            _ => None,
        }
    }

    /// Reads the memory review on the right, or once the running send is answered.
    pub(super) fn load_memory(&mut self, cx: &mut Context<'_, Self>) {
        let Some((run, review)) = self.open_memory() else {
            return;
        };
        if review.send.running {
            review.send.refresh = true;
            return;
        }
        review.reading = true;
        review.read_error = None;
        let only = review.only.clone();
        self.work(
            move |client| read_groups(client, only),
            cx,
            move |this, result, cx| {
                let Some(review) = this.memory_at(run) else {
                    return;
                };
                review.reading = false;
                match result {
                    Ok(fresh) => {
                        review.groups = memory::merge(&review.groups, fresh);
                        memory::retain_picks(&review.groups, &mut review.picks);
                        review.loaded = true;
                    }
                    Err(error) => review.read_error = Some(inbox::error_text(&error)),
                }
                cx.notify();
            },
        );
        cx.notify();
    }

    fn pick_memory(&mut self, id: i64, pick: WireDecision, cx: &mut Context<'_, Self>) {
        if let Some((_, review)) = self.open_memory().filter(|(_, review)| review.can_edit()) {
            if review.picks.get(&id) == Some(&pick) {
                let _cleared = review.picks.remove(&id);
            } else {
                let _previous = review.picks.insert(id, pick);
            }
        }
        cx.notify();
    }

    fn approve_all(&mut self, cx: &mut Context<'_, Self>) {
        if let Some((_, review)) = self.open_memory().filter(|(_, review)| review.can_edit()) {
            for id in memory::eligible(&review.groups) {
                let _previous = review.picks.insert(id, WireDecision::Approve);
            }
        }
        cx.notify();
    }

    fn send_memory(&mut self, cx: &mut Context<'_, Self>) {
        let Some((run, review)) = self.open_memory() else {
            return;
        };
        if !review.can_edit() {
            return;
        }
        let eligible = memory::eligible(&review.groups);
        let Some(params) = memory::decide_params(&eligible, &review.picks, inbox::request_id())
        else {
            return;
        };
        review.send.running = true;
        review.send_error = None;
        self.call(
            BOT_MEMORY_DECIDE,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<MemoryDecideResult, ClientError>, cx| {
                let Some(review) = this.memory_at(run) else {
                    return;
                };
                review.send.running = false;
                match result {
                    Ok(decided) => {
                        memory::resolve(&mut review.groups, &mut review.picks, decided.proposals);
                    }
                    Err(error) => review.send_error = Some(inbox::error_text(&error)),
                }
                if std::mem::take(&mut review.send.refresh) {
                    this.load_memory(cx);
                }
                cx.notify();
            },
        );
        cx.notify();
    }

    /// Draws the memory review and its actions.
    pub(super) fn render_memory(
        review: &MemoryReview,
        cx: &mut Context<'_, Self>,
    ) -> (Vec<AnyElement>, Option<AnyElement>) {
        let mut body = Vec::new();
        let errors: Vec<(String, u32)> = [&review.read_error, &review.send_error]
            .into_iter()
            .flatten()
            .map(|reason| (text::inbox::failed(reason), theme::RED_TEXT))
            .collect();
        body.extend(banner(errors));
        if review.read_error.is_some() {
            body.push(
                button(
                    "inbox-memory-retry",
                    text::inbox::RETRY.get(),
                    Look::Secondary,
                    true,
                )
                .on_click(cx.listener(|this, _, _, cx| this.load_memory(cx)))
                .into_any_element(),
            );
        }
        if !review.loaded {
            if review.read_error.is_none() {
                body.push(note(text::inbox::MEMORY_LOADING.get(), theme::MUTED));
            }
            return (body, None);
        }
        if review.only.is_some() {
            body.push(
                match review
                    .groups
                    .first()
                    .and_then(|group| group.broken.as_ref())
                {
                    Some(reason) => note(text::inbox::memory_broken(reason), theme::AMBER),
                    None => note(text::inbox::MEMORY_REPAIRED.get(), theme::GREEN),
                },
            );
            return (body, None);
        }
        let shown: Vec<&Group> = review
            .groups
            .iter()
            .filter(|group| !group.proposals.is_empty())
            .collect();
        if shown.is_empty() {
            body.push(note(text::inbox::MEMORY_EMPTY.get(), theme::MUTED));
            return (body, None);
        }
        for group in shown {
            body.push(render_group(group, review, cx));
        }
        (body, Some(memory_actions(review, cx)))
    }
}

fn memory_actions(review: &MemoryReview, cx: &mut Context<'_, InboxView>) -> AnyElement {
    let eligible = memory::eligible(&review.groups);
    let all = review.can_edit() && !eligible.is_empty();
    let send = review.can_edit() && !review.picks.is_empty();
    actions(
        Vec::new(),
        vec![
            button(
                "inbox-memory-all",
                text::inbox::MEMORY_APPROVE_ALL.get(),
                Look::Secondary,
                all,
            )
            .when(all, |button| {
                button.on_click(cx.listener(|this, _, _, cx| this.approve_all(cx)))
            })
            .into_any_element(),
            button(
                "inbox-memory-send",
                text::inbox::memory_send(review.picks.len()),
                Look::Primary,
                send,
            )
            .when(send, |button| {
                button.on_click(cx.listener(|this, _, _, cx| this.send_memory(cx)))
            })
            .into_any_element(),
        ],
    )
}

fn render_group(
    group: &Group,
    review: &MemoryReview,
    cx: &mut Context<'_, InboxView>,
) -> AnyElement {
    let enabled = review.can_edit() && group.broken.is_none();
    div()
        .flex()
        .flex_col()
        .gap_1()
        .pt_2()
        .child(
            div()
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(rgb(theme::TEXT))
                .child(text::inbox::bot(&group.bot)),
        )
        .children(
            group
                .broken
                .as_ref()
                .map(|reason| note(text::inbox::memory_broken(reason), theme::AMBER)),
        )
        .children(
            group.proposals.iter().map(|proposal| {
                render_proposal(proposal, review.picks.get(&proposal.id), enabled, cx)
            }),
        )
        .into_any_element()
}

fn render_proposal(
    proposal: &WireProposal,
    picked: Option<&WireDecision>,
    enabled: bool,
    cx: &mut Context<'_, InboxView>,
) -> AnyElement {
    let id = proposal.id;
    let choices = (proposal.status == WireProposalStatus::Pending).then(|| {
        div()
            .flex()
            .gap_2()
            .child(choice(id, WireDecision::Approve, picked, enabled, cx))
            .child(choice(id, WireDecision::Reject, picked, enabled, cx))
    });
    let outcome = memory::status_label(proposal.status).map(|label| {
        let reason = proposal
            .reason
            .clone()
            .filter(|_| proposal.status == WireProposalStatus::Conflict);
        div()
            .flex()
            .flex_col()
            .child(div().text_color(rgb(theme::AMBER)).child(label))
            .children(reason.map(|reason| div().text_color(rgb(theme::TEXT3)).child(reason)))
    });
    div()
        .flex()
        .flex_col()
        .gap_1()
        .py_1()
        .border_t_1()
        .border_color(rgb(theme::LINE))
        .child(
            div()
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .child(memory::label(proposal)),
        )
        .children(proposal.target_text.clone().map(|old| {
            div()
                .line_through()
                .text_color(rgb(theme::MUTED))
                .child(old)
        }))
        .children(
            proposal
                .text
                .clone()
                .map(|new| div().text_color(rgb(theme::TEXT2)).child(new)),
        )
        .children(choices)
        .children(outcome)
        .into_any_element()
}

fn choice(
    id: i64,
    pick: WireDecision,
    picked: Option<&WireDecision>,
    enabled: bool,
    cx: &mut Context<'_, InboxView>,
) -> AnyElement {
    let (label, key) = match pick {
        WireDecision::Approve => (text::inbox::MEMORY_APPROVE.get(), "approve"),
        WireDecision::Reject => (text::inbox::MEMORY_REJECT.get(), "reject"),
    };
    let on = picked == Some(&pick);
    let look = if on { Look::Primary } else { Look::Secondary };
    button(
        gpui::ElementId::Name(format!("inbox-memory-{key}-{id}").into()),
        format!("{} {label}", super::mark(on, true)),
        look,
        enabled,
    )
    .when(enabled, |button| {
        button.on_click(cx.listener(move |this, _, _, cx| this.pick_memory(id, pick, cx)))
    })
    .into_any_element()
}
