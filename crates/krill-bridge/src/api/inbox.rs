//! Inbox, bot memory review and decision (`bots.*`, `orch.decision_*`) calls
//! exported to Flutter.

pub mod views;

use anyhow::{Result, anyhow};
use krill_protocol::bots::{
    BOT_LIST, BOT_MEMORY_DECIDE, BOT_MEMORY_SHOW, BotList, INBOX_DONE, INBOX_LIST, INBOX_SHOW,
    InboxId, InboxList, MemoryDecide, MemoryShow, WireDecision,
};
use krill_protocol::orch::{Caller, DECISION_ANSWER, DECISION_SHOW, DecisionPick, RequestKey};
use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::api::inbox::views::{
    BotView, BotsEnvelope, DecisionEnvelope, DecisionView, InboxItemView, InboxListView,
    ItemEnvelope, MemoryDecisionView, MemoryView, ProposalView, ProposalsEnvelope,
};
use crate::api::rpc::typed_call;
use crate::api::session::Session;

#[derive(Deserialize)]
struct ItemCount {
    items: Vec<IgnoredAny>,
}

/// How the screen answers a decision bundle.
///
/// Each variant is one request shape the Inbox screen sends today.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DecisionAnswerInput {
    /// Apply the recommended option of the listed one-based items.
    RecommendedItems {
        /// One-based item numbers.
        items: Vec<u32>,
    },
    /// Answer items with the user's own picks.
    Picks {
        /// The user's answers.
        picks: Vec<DecisionPickView>,
    },
}

/// The user's answer to one decision item.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DecisionPickView {
    /// Select an offered option.
    Choice {
        /// One-based item number.
        item: u32,
        /// Selected option key.
        key: String,
    },
    /// Give a free-form answer.
    Text {
        /// One-based item number.
        item: u32,
        /// The user's answer.
        text: String,
    },
}

impl From<DecisionPickView> for DecisionPick {
    fn from(pick: DecisionPickView) -> Self {
        match pick {
            DecisionPickView::Choice { item, key } => Self::Choice { item, key },
            DecisionPickView::Text { item, text } => Self::Text { item, text },
        }
    }
}

/// Mutation identity the phone app sends: terminal 0 plus a request id.
pub(crate) fn user_key(request_id: String) -> RequestKey {
    RequestKey {
        caller: Caller { terminal: 0 },
        request_id,
        replay_only: false,
    }
}

/// `orch.decision_show` parameters; the caller is left out like the Dart screen does.
#[derive(Serialize)]
struct DecisionShowParams {
    id: i64,
}

/// `orch.decision_answer` parameters with only the keys the screen sends.
#[derive(Serialize)]
struct DecisionAnswerParams {
    id: i64,
    request_id: String,
    expected_version: i64,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    recommended: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    recommended_items: Vec<u32>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    picks: Vec<DecisionPick>,
}

fn answer_params(
    id: i64,
    request_id: String,
    expected_version: i64,
    answer: DecisionAnswerInput,
) -> DecisionAnswerParams {
    let mut params = DecisionAnswerParams {
        id,
        request_id,
        expected_version,
        recommended: false,
        recommended_items: Vec::new(),
        picks: Vec::new(),
    };
    match answer {
        DecisionAnswerInput::RecommendedItems { items } => {
            params.recommended = true;
            params.recommended_items = items;
        }
        DecisionAnswerInput::Picks { picks } => {
            params.picks = picks.into_iter().map(DecisionPick::from).collect();
        }
    }
    params
}

fn memory_decide_params(
    request_id: String,
    decisions: Vec<MemoryDecisionView>,
) -> Result<MemoryDecide> {
    let decisions = decisions
        .into_iter()
        .map(|decision| {
            let pick: WireDecision =
                serde_json::from_value(Value::String(decision.pick.clone()))
                    .map_err(|_| anyhow!("invalid:memory pick:{}", decision.pick))?;
            Ok((decision.id, pick))
        })
        .collect::<Result<Vec<_>>>()?;
    Ok(MemoryDecide {
        key: user_key(request_id),
        decisions,
    })
}

impl Session {
    /// Lists Inbox items, newest first.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn inbox_list(&self, include_done: bool) -> Result<InboxListView> {
        typed_call(self, INBOX_LIST, &InboxList { include_done }).await
    }

    /// Counts the open Inbox items for the badge.
    ///
    /// Reads only the length of `items`, so one item the list screen cannot
    /// read still counts, as the Dart badge counted it.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request, or
    /// `decode:bots.inbox_list:<error>` when `items` is not a list.
    pub async fn inbox_open_count(&self) -> Result<u32> {
        let reply: ItemCount = typed_call(
            self,
            INBOX_LIST,
            &InboxList {
                include_done: false,
            },
        )
        .await?;
        Ok(u32::try_from(reply.items.len())?)
    }

    /// Reads one Inbox item.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the item does not exist.
    pub async fn inbox_show(&self, request_id: String, id: i64) -> Result<InboxItemView> {
        let params = InboxId {
            key: user_key(request_id),
            id,
        };
        let reply: ItemEnvelope = typed_call(self, INBOX_SHOW, &params).await?;
        Ok(reply.item)
    }

    /// Marks an Inbox item done and returns it.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn inbox_done(&self, request_id: String, id: i64) -> Result<InboxItemView> {
        let params = InboxId {
            key: user_key(request_id),
            id,
        };
        let reply: ItemEnvelope = typed_call(self, INBOX_DONE, &params).await?;
        Ok(reply.item)
    }

    /// Reads a bot's memory and its outstanding proposals.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the bot is unknown.
    pub async fn memory_show(&self, request_id: String, bot: String) -> Result<MemoryView> {
        let params = MemoryShow {
            key: user_key(request_id),
            bot: Some(bot),
        };
        typed_call(self, BOT_MEMORY_SHOW, &params).await
    }

    /// Lists registered bots in name order.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn bot_list(&self, include_archived: bool) -> Result<Vec<BotView>> {
        let reply: BotsEnvelope = typed_call(self, BOT_LIST, &BotList { include_archived }).await?;
        Ok(reply.bots)
    }

    /// Approves or rejects memory proposals and returns the resolved ones.
    ///
    /// # Errors
    /// Returns `invalid:memory pick:<pick>` for a pick other than `approve` or
    /// `reject`, or `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn memory_decide(
        &self,
        request_id: String,
        decisions: Vec<MemoryDecisionView>,
    ) -> Result<Vec<ProposalView>> {
        let params = memory_decide_params(request_id, decisions)?;
        let reply: ProposalsEnvelope = typed_call(self, BOT_MEMORY_DECIDE, &params).await?;
        Ok(reply.proposals)
    }

    /// Reads a decision bundle.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the decision does not exist.
    pub async fn decision_show(&self, id: i64) -> Result<DecisionView> {
        let reply: DecisionEnvelope =
            typed_call(self, DECISION_SHOW, &DecisionShowParams { id }).await?;
        Ok(reply.decision)
    }

    /// Records answers to a decision bundle read at `expected_version`.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the bundle is closed or changed.
    pub async fn decision_answer(
        &self,
        id: i64,
        request_id: String,
        expected_version: i64,
        answer: DecisionAnswerInput,
    ) -> Result<DecisionView> {
        let params = answer_params(id, request_id, expected_version, answer);
        let reply: DecisionEnvelope = typed_call(self, DECISION_ANSWER, &params).await?;
        Ok(reply.decision)
    }
}

#[cfg(all(test, unix))]
mod tests {
    use serde_json::json;

    use super::views::*;
    use super::*;
    use crate::api::rpc::tests::run;

    fn key(id: &str) -> Value {
        json!({"caller": {"terminal": 0}, "request_id": id})
    }

    #[test]
    fn write_params_use_the_user_key() {
        let item = InboxId {
            key: user_key("k1".into()),
            id: 7,
        };
        assert_eq!(
            serde_json::to_value(item).unwrap(),
            json!({"key": key("k1"), "id": 7})
        );
        let memory = MemoryShow {
            key: user_key("k2".into()),
            bot: Some("helper".into()),
        };
        assert_eq!(
            serde_json::to_value(memory).unwrap(),
            json!({"key": key("k2"), "bot": "helper"})
        );
        let decide = memory_decide_params(
            "k3".into(),
            vec![
                MemoryDecisionView {
                    id: 4,
                    pick: "approve".into(),
                },
                MemoryDecisionView {
                    id: 5,
                    pick: "reject".into(),
                },
            ],
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(decide).unwrap(),
            json!({"key": key("k3"), "decisions": [[4, "approve"], [5, "reject"]]})
        );
        assert_eq!(
            serde_json::to_value(DecisionShowParams { id: 9 }).unwrap(),
            json!({"id": 9})
        );
    }

    #[test]
    fn memory_decide_rejects_an_unknown_pick() {
        let error = memory_decide_params(
            "k".into(),
            vec![MemoryDecisionView {
                id: 1,
                pick: "maybe".into(),
            }],
        )
        .unwrap_err();
        assert_eq!(error.to_string(), "invalid:memory pick:maybe");
    }

    #[test]
    fn decision_answer_params_have_the_two_shapes_the_screen_sends() {
        let items = answer_params(
            5,
            "k2".into(),
            2,
            DecisionAnswerInput::RecommendedItems { items: vec![1, 3] },
        );
        let items = serde_json::to_value(items).unwrap();
        assert_eq!(
            items,
            json!({"id": 5, "request_id": "k2", "expected_version": 2,
                "recommended": true, "recommended_items": [1, 3]})
        );
        let picks = answer_params(
            5,
            "k3".into(),
            2,
            DecisionAnswerInput::Picks {
                picks: vec![
                    DecisionPickView::Choice {
                        item: 1,
                        key: "a".into(),
                    },
                    DecisionPickView::Text {
                        item: 2,
                        text: "free".into(),
                    },
                ],
            },
        );
        let picks = serde_json::to_value(picks).unwrap();
        assert_eq!(
            picks,
            json!({"id": 5, "request_id": "k3", "expected_version": 2,
                "picks": [{"type": "choice", "item": 1, "key": "a"},
                          {"type": "text", "item": 2, "text": "free"}]})
        );
        let items: krill_protocol::orch::DecisionAnswer = serde_json::from_value(items).unwrap();
        assert_eq!((items.id, items.expected_version), (5, Some(2)));
        assert!(items.key.is_none() && items.recommended && items.picks.is_empty());
        assert_eq!(items.recommended_items, [1, 3]);
        let picks: krill_protocol::orch::DecisionAnswer = serde_json::from_value(picks).unwrap();
        assert!(!picks.recommended && picks.recommended_items.is_empty());
        assert_eq!(
            picks.picks,
            [
                DecisionPick::Choice {
                    item: 1,
                    key: "a".into()
                },
                DecisionPick::Text {
                    item: 2,
                    text: "free".into()
                },
            ]
        );
    }

    #[test]
    fn inbox_item_follows_dart_strictness() {
        let item: InboxItemView = serde_json::from_value(json!({
            "id": 1, "kind": "from_the_future", "title": "t", "body": "", "created_at": 5,
            "extra": true,
        }))
        .unwrap();
        assert_eq!(item.kind, "from_the_future");
        assert_eq!(
            (item.done_at, item.wiki_batch, item.bot.as_deref()),
            (None, None, None)
        );
        for missing in ["id", "kind", "title", "body", "created_at"] {
            let mut value =
                json!({"id": 1, "kind": "k", "title": "t", "body": "", "created_at": 5});
            let _removed = value.as_object_mut().unwrap().remove(missing);
            assert!(
                serde_json::from_value::<InboxItemView>(value).is_err(),
                "{missing}"
            );
        }
    }

    #[test]
    fn proposal_defaults_follow_dart() {
        let proposal: ProposalView = serde_json::from_value(json!({
            "id": 3, "section": "novel", "op": "merge", "bot_id": 1, "created_at": 1,
        }))
        .unwrap();
        assert_eq!(proposal.status, None);
        assert_eq!(
            (proposal.section.as_str(), proposal.op.as_str()),
            ("novel", "merge")
        );
        for missing in ["id", "section", "op"] {
            let mut value = json!({"id": 3, "section": "pref", "op": "add"});
            let _removed = value.as_object_mut().unwrap().remove(missing);
            assert!(
                serde_json::from_value::<ProposalView>(value).is_err(),
                "{missing}"
            );
        }
        let memory: MemoryView =
            serde_json::from_value(json!({"text": "x", "pending": []})).unwrap();
        assert_eq!(memory.broken, None);
        assert!(serde_json::from_value::<MemoryView>(json!({"text": "x"})).is_err());
    }

    #[test]
    fn decision_view_reads_what_the_protocol_type_writes() {
        let stored = krill_protocol::orch::DecisionView {
            id: 7,
            run_id: 3,
            status: krill_protocol::orch::DecisionState::Open,
            title: "Plan".into(),
            items: vec![krill_protocol::orch::DecisionItem {
                question: "Which?".into(),
                context: None,
                options: vec![krill_protocol::orch::DecisionOption {
                    key: "a".into(),
                    label: "A".into(),
                    tradeoff: None,
                }],
                recommended: Some("a".into()),
                tasks: vec![1],
                question_seq: None,
            }],
            answers: [
                (
                    2,
                    krill_protocol::orch::DecisionAnswerValue::Text("t".into()),
                ),
                (
                    1,
                    krill_protocol::orch::DecisionAnswerValue::Choice("a".into()),
                ),
            ]
            .into(),
            inbox_id: Some(9),
            message_seq: None,
            created_at: 1,
            updated_at: 2,
            version: 4,
        };
        let value =
            serde_json::to_value(krill_protocol::orch::DecisionShowResult { decision: stored })
                .unwrap();
        let envelope: DecisionEnvelope = serde_json::from_value(value).unwrap();
        let view = envelope.decision;
        assert_eq!(
            (view.status.as_deref(), view.version, view.inbox_id),
            (Some("open"), Some(4), Some(9))
        );
        assert_eq!(view.items[0].options[0].label, "A");
        assert_eq!(view.items[0].context, None);
        let numbers: Vec<_> = view.answers.iter().map(|a| a.item).collect();
        assert_eq!(numbers, [1, 2]);
        assert_eq!(view.answers[0].choice.as_deref(), Some("a"));
        assert_eq!(view.answers[1].text.as_deref(), Some("t"));
    }

    #[test]
    fn decision_view_defaults_follow_dart() {
        let view: DecisionView = serde_json::from_value(json!({
            "title": null, "items": null, "answers": null,
            "status": "reopened", "version": null,
        }))
        .unwrap();
        assert_eq!(view.title, "");
        assert!(view.items.is_empty() && view.answers.is_empty());
        assert_eq!(view.status.as_deref(), Some("reopened"));
        assert_eq!(view.version, None);
        let bare: DecisionView = serde_json::from_value(json!({})).unwrap();
        assert_eq!(
            (bare.status, bare.version, bare.inbox_id),
            (None, None, None)
        );
        let odd: DecisionView = serde_json::from_value(json!({
            "answers": {"x": {"text": "ignored"}, "2": {"choice": "a", "text": "both"}, "3": {}},
        }))
        .unwrap();
        let shape: Vec<_> = odd
            .answers
            .iter()
            .map(|a| (a.item, a.choice.clone(), a.text.clone()))
            .collect();
        assert_eq!(
            shape,
            [
                (2, Some("a".to_owned()), Some("both".to_owned())),
                (3, None, None)
            ]
        );
        let item: DecisionItemView = serde_json::from_value(json!({"options": []})).unwrap();
        assert_eq!(item.question, "");
        assert!(serde_json::from_value::<DecisionItemView>(json!({"question": "q"})).is_err());
        assert!(serde_json::from_value::<DecisionOptionView>(json!({"key": "a"})).is_err());
    }

    #[test]
    fn show_returns_the_item_inside_the_envelope() {
        let item = run(
            Ok(
                json!({"item": {"id": 4, "kind": "notify", "title": "t", "body": "b",
                "created_at": 9}, "next": "x"}),
            ),
            async |session| session.inbox_show("k".into(), 4).await,
        )
        .unwrap()
        .unwrap();
        assert_eq!(item.id, 4);
    }

    #[test]
    fn open_count_counts_items_the_list_cannot_read() {
        let reply = json!({"items": [{"id": 1}, {"title": 3}, 7]});
        let count = run(Ok(reply), async |session| session.inbox_open_count().await)
            .unwrap()
            .unwrap();
        assert_eq!(count, 3);
        let error = run(Ok(json!({})), async |session| {
            session.inbox_open_count().await
        })
        .unwrap()
        .unwrap_err();
        assert!(
            error.to_string().starts_with("decode:bots.inbox_list:"),
            "{error}"
        );
    }

    #[test]
    fn missing_list_is_a_decode_error() {
        let error = run(Ok(json!({})), async |session| {
            session.inbox_list(false).await
        })
        .unwrap()
        .unwrap_err();
        assert!(
            error.to_string().starts_with("decode:bots.inbox_list:"),
            "{error}"
        );
    }
}
