//! Result types of the typed Inbox calls (`bots.*`, `orch.decision_*`).
//!
//! Required and defaulted fields mirror what the Dart screens do with the old
//! JSON: a field the screen casts non-null stays required, one it treats as
//! null or compares loosely gets a default. Kinds and statuses stay wire
//! strings because the screens compare them and ignore values they do not know.

use std::collections::HashMap;

use serde::{Deserialize, Deserializer};

/// One Inbox item.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct InboxItemView {
    /// Item identifier.
    pub id: i64,
    /// Wire kind such as `notify`, `wiki_batch`, `bot_memory` or `decision`.
    pub kind: String,
    /// Short summary.
    pub title: String,
    /// Longer text, possibly empty.
    pub body: String,
    /// Related ticket.
    pub ticket_id: Option<i64>,
    /// Related job.
    pub job_id: Option<i64>,
    /// Related agenda entry.
    pub agenda_id: Option<i64>,
    /// Related message.
    pub message_id: Option<i64>,
    /// Related bot name.
    pub bot: Option<String>,
    /// Creation time in Unix milliseconds.
    pub created_at: i64,
    /// Completion time in Unix milliseconds, if done.
    pub done_at: Option<i64>,
    /// Wiki batch this item announces.
    pub wiki_batch: Option<i64>,
    /// Rejected replica edit this item asks the user to resolve.
    pub wiki_edit_id: Option<String>,
    /// Decision bundle this item announces.
    pub decision_id: Option<i64>,
}

/// Inbox items, newest first.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct InboxListView {
    /// Items in the daemon's order.
    pub items: Vec<InboxItemView>,
}

/// A registered bot.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct BotView {
    /// Unique registry name.
    pub name: String,
    /// Archive time in Unix milliseconds, if archived.
    pub archived_at: Option<i64>,
}

/// A proposed change to a bot's memory.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct ProposalView {
    /// Proposal identifier.
    pub id: i64,
    /// Rule section such as `pref` or `process`.
    pub section: String,
    /// Edit such as `add`, `replace` or `remove`.
    pub op: String,
    /// Review state such as `pending`, `approved`, `rejected` or `conflict`.
    pub status: Option<String>,
    /// Expected text of the original item.
    pub target_text: Option<String>,
    /// New item text.
    pub text: Option<String>,
    /// Reason an edit could not be applied.
    pub reason: Option<String>,
}

/// A bot's memory review state.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct MemoryView {
    /// Reason the memory document cannot be edited, if broken.
    pub broken: Option<String>,
    /// Outstanding proposals.
    pub pending: Vec<ProposalView>,
}

/// The user's decision on one proposal.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MemoryDecisionView {
    /// Proposal identifier.
    pub id: i64,
    /// `approve` or `reject`.
    pub pick: String,
}

/// One offered answer of a decision item.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct DecisionOptionView {
    /// Key used to select this answer.
    pub key: String,
    /// Display label.
    pub label: String,
    /// Consequence of selecting this answer.
    pub tradeoff: Option<String>,
}

/// One question of a decision bundle.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct DecisionItemView {
    /// Question for the user; empty when missing.
    #[serde(default)]
    pub question: String,
    /// Background for answering.
    pub context: Option<String>,
    /// Offered answers.
    pub options: Vec<DecisionOptionView>,
    /// Key of the recommended answer.
    pub recommended: Option<String>,
}

/// The saved answer to one decision item.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct DecisionAnswerView {
    /// One-based item number.
    #[serde(skip)]
    pub item: u32,
    /// Option key the user chose.
    pub choice: Option<String>,
    /// Free-form answer; wins over `choice` when both are present.
    pub text: Option<String>,
}

fn null_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: Deserializer<'de>,
    T: Default + Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(deserializer)?.unwrap_or_default())
}

/// Reads answers keyed by item number; keys that are not numbers are dropped.
fn answers<'de, D>(deserializer: D) -> Result<Vec<DecisionAnswerView>, D::Error>
where
    D: Deserializer<'de>,
{
    let map: HashMap<String, DecisionAnswerView> = null_default(deserializer)?;
    let mut list: Vec<DecisionAnswerView> = map
        .into_iter()
        .filter_map(|(key, answer)| {
            key.parse()
                .ok()
                .map(|item| DecisionAnswerView { item, ..answer })
        })
        .collect();
    list.sort_by_key(|answer| answer.item);
    Ok(list)
}

/// A decision bundle awaiting or holding the user's answers.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct DecisionView {
    /// Title shown in the Inbox; empty when missing.
    #[serde(default, deserialize_with = "null_default")]
    pub title: String,
    /// Wire status such as `open`, `answered` or `cancelled`.
    pub status: Option<String>,
    /// Version the answer must be composed against.
    pub version: Option<i64>,
    /// Linked Inbox item.
    pub inbox_id: Option<i64>,
    /// Questions in presentation order.
    #[serde(default, deserialize_with = "null_default")]
    pub items: Vec<DecisionItemView>,
    /// Saved answers in item order.
    #[serde(default, deserialize_with = "answers")]
    pub answers: Vec<DecisionAnswerView>,
}

/// Envelope of results that carry one Inbox item.
#[derive(Deserialize)]
pub(crate) struct ItemEnvelope {
    pub item: InboxItemView,
}

/// Envelope of `bots.bot_list`.
#[derive(Deserialize)]
pub(crate) struct BotsEnvelope {
    pub bots: Vec<BotView>,
}

/// Envelope of `bots.memory_decide`.
#[derive(Deserialize)]
pub(crate) struct ProposalsEnvelope {
    pub proposals: Vec<ProposalView>,
}

/// Envelope of the decision results.
#[derive(Deserialize)]
pub(crate) struct DecisionEnvelope {
    pub decision: DecisionView,
}
