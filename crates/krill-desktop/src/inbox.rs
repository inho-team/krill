//! Inbox model: items read from `bots.inbox_list`, what each kind asks of the
//! user, the request parameters, and the events that refresh it.
//!
//! Items are read leniently from JSON so a kind added by a newer daemon still
//! lists as a plain notice. The reviews of wiki batches, bot memory, and
//! decisions live in [`batch`], [`memory`], and [`decision`].

pub mod batch;
pub mod decision;
pub mod memory;

use std::sync::atomic::{AtomicU64, Ordering};

use krill_client::ClientError;
use krill_client::layout::new_request_id;
use krill_protocol::api::Event;
use krill_protocol::bots::{BOT_MEMORY_FORBIDDEN, InboxId, InboxList, WireInboxKind};
use krill_protocol::errors;
use krill_protocol::orch::{Caller, RequestKey};
use serde_json::Value;

use crate::{agents, git_panel, text};

/// Tab id of the Inbox among a space's file tabs; never a daemon path or a wiki key.
pub const TAB_ID: &str = "inbox:";
/// Most items the list keeps; the rest are counted.
pub const MAX_ITEMS: usize = 500;
/// Longest title kept, in characters.
const MAX_TITLE_CHARS: usize = 200;
/// Longest body kept, in characters.
pub const MAX_BODY_CHARS: usize = 20_000;
/// The terminal number the daemon reads as the user rather than an agent session.
const USER: u32 = 0;

/// Numbers fallback request identifiers within this process.
static NEXT: AtomicU64 = AtomicU64::new(1);

/// Returns whether tab id `id` is the Inbox.
#[must_use]
pub fn is_tab(id: &str) -> bool {
    id == TAB_ID
}

/// A fresh idempotency key for one action.
#[must_use]
pub fn request_id() -> String {
    new_request_id().unwrap_or_else(|_| {
        let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
        format!("desktop-inbox-{}-{sequence}", std::process::id())
    })
}

/// The mutation identity of the user.
#[must_use]
pub fn user_key(request_id: String) -> RequestKey {
    RequestKey {
        caller: Caller { terminal: USER },
        request_id,
        replay_only: false,
    }
}

/// Parameters of `bots.inbox_list`.
#[must_use]
pub fn list_params(include_done: bool) -> InboxList {
    InboxList { include_done }
}

/// Parameters of `bots.inbox_show` and `bots.inbox_done` for item `id`.
#[must_use]
pub fn item_params(id: i64, request_id: String) -> InboxId {
    InboxId {
        key: user_key(request_id),
        id,
    }
}

/// One Inbox item.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Item {
    /// Item identifier.
    pub id: i64,
    /// Wire kind such as `notify` or `decision`; unknown kinds are kept as they are.
    pub kind: String,
    /// Short summary, cut to a readable length.
    pub title: String,
    /// Longer text, possibly empty, cut to [`MAX_BODY_CHARS`].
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
    /// Completion time in Unix milliseconds, once done.
    pub done_at: Option<i64>,
    /// Wiki batch this item announces.
    pub wiki_batch: Option<i64>,
    /// Rejected replica edit this item asks the user to resolve.
    pub wiki_edit_id: Option<String>,
    /// Decision bundle this item announces.
    pub decision_id: Option<i64>,
}

/// What the detail of an item shows and lets the user do.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Detail {
    /// The title, references, and body; `done` offers the done button.
    Summary {
        /// Whether the item can be marked done here.
        done: bool,
    },
    /// Keep or revert the rejected replica edit with this identifier.
    WikiEdit(String),
    /// Review of this wiki batch.
    WikiBatch(i64),
    /// Review of every bot's memory proposals.
    BotMemory,
    /// Why this bot's memory file is broken.
    BotMemoryBroken(String),
    /// Answers to this decision bundle.
    Decision(i64),
}

impl Item {
    /// Reads one item of a daemon reply; `None` when its id or kind is missing.
    #[must_use]
    pub fn from_value(value: &Value) -> Option<Self> {
        let int = |key: &str| value.get(key).and_then(Value::as_i64);
        let string = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
        Some(Self {
            id: int("id")?,
            kind: string("kind")?,
            title: cut(&string("title").unwrap_or_default(), MAX_TITLE_CHARS),
            body: cut(&string("body").unwrap_or_default(), MAX_BODY_CHARS),
            ticket_id: int("ticket_id"),
            job_id: int("job_id"),
            agenda_id: int("agenda_id"),
            message_id: int("message_id"),
            bot: string("bot"),
            created_at: int("created_at").unwrap_or_default(),
            done_at: int("done_at"),
            wiki_batch: int("wiki_batch"),
            wiki_edit_id: string("wiki_edit_id"),
            decision_id: int("decision_id"),
        })
    }

    /// The kind, when this build knows it.
    #[must_use]
    pub fn known_kind(&self) -> Option<WireInboxKind> {
        serde_json::from_value(Value::String(self.kind.clone())).ok()
    }

    /// Whether the item was marked done.
    #[must_use]
    pub fn is_done(&self) -> bool {
        self.done_at.is_some()
    }

    /// Whether the item waits for a review the user must open.
    #[must_use]
    pub fn needs_review(&self) -> bool {
        !self.is_done()
            && (matches!(
                self.known_kind(),
                Some(WireInboxKind::WikiBatch | WireInboxKind::BotMemory | WireInboxKind::Decision)
            ) || self.wiki_edit_id.is_some())
    }

    /// What the detail shows; follows the phone app so both act alike.
    #[must_use]
    pub fn detail(&self) -> Detail {
        let kind = self.known_kind();
        match (kind, self.wiki_batch, self.decision_id, &self.bot) {
            (Some(WireInboxKind::WikiBatch), Some(batch), _, _) => Detail::WikiBatch(batch),
            (Some(WireInboxKind::BotMemory), _, _, _) => Detail::BotMemory,
            (Some(WireInboxKind::BotMemoryBroken), _, _, Some(bot)) => {
                Detail::BotMemoryBroken(bot.clone())
            }
            (Some(WireInboxKind::Decision), _, Some(decision), _) => Detail::Decision(decision),
            // Without the review's id these wait on another client and cannot be dismissed.
            (
                Some(
                    WireInboxKind::WikiBatch
                    | WireInboxKind::BotMemoryBroken
                    | WireInboxKind::Decision,
                ),
                _,
                _,
                _,
            ) => Detail::Summary { done: false },
            _ => match &self.wiki_edit_id {
                Some(edit) if !self.is_done() => Detail::WikiEdit(edit.clone()),
                _ => Detail::Summary {
                    done: !self.is_done(),
                },
            },
        }
    }

    /// Words for the related bot, ticket, job, agenda entry, and message.
    #[must_use]
    pub fn references(&self) -> Vec<String> {
        let mut refs = Vec::new();
        if let Some(bot) = &self.bot {
            refs.push(text::inbox::bot(bot));
        }
        refs.extend(self.ticket_id.map(text::inbox::ticket));
        refs.extend(self.job_id.map(text::inbox::job));
        refs.extend(self.agenda_id.map(text::inbox::agenda));
        refs.extend(self.message_id.map(text::inbox::message));
        refs
    }

    /// The line under the title: kind, bot, and how long ago it came.
    #[must_use]
    pub fn meta(&self, now_ms: i64) -> String {
        let mut parts = vec![kind_label(&self.kind).to_owned()];
        if let Some(bot) = &self.bot {
            parts.push(text::inbox::bot(bot));
        }
        parts.push(text::inbox::ago(&agents::elapsed(now_ms, self.created_at)));
        parts.join(" · ")
    }
}

/// Words for an item kind; an unknown kind shows as the daemon wrote it.
#[must_use]
pub fn kind_label(kind: &str) -> &str {
    let Ok(known) = serde_json::from_value::<WireInboxKind>(Value::String(kind.to_owned())) else {
        return kind;
    };
    match known {
        WireInboxKind::Notify => text::inbox::KIND_NOTIFY.get(),
        WireInboxKind::TicketBlocked => text::inbox::KIND_TICKET_BLOCKED.get(),
        WireInboxKind::TicketToMe => text::inbox::KIND_TICKET_TO_ME.get(),
        WireInboxKind::Reminder => text::inbox::KIND_REMINDER.get(),
        WireInboxKind::JobFailed => text::inbox::KIND_JOB_FAILED.get(),
        WireInboxKind::JobDisabled => text::inbox::KIND_JOB_DISABLED.get(),
        WireInboxKind::JobBlocked => text::inbox::KIND_JOB_BLOCKED.get(),
        WireInboxKind::HopRefused => text::inbox::KIND_HOP_REFUSED.get(),
        WireInboxKind::EnvMissing => text::inbox::KIND_ENV_MISSING.get(),
        WireInboxKind::WikiBatch => text::inbox::KIND_WIKI_BATCH.get(),
        WireInboxKind::WikiConflict => text::inbox::KIND_WIKI_CONFLICT.get(),
        WireInboxKind::BotMemory => text::inbox::KIND_BOT_MEMORY.get(),
        WireInboxKind::BotMemoryBroken => text::inbox::KIND_BOT_MEMORY_BROKEN.get(),
        WireInboxKind::Decision => text::inbox::KIND_DECISION.get(),
    }
}

/// Items of one `bots.inbox_list` reply, newest first, capped at [`MAX_ITEMS`].
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Listed {
    /// Items kept.
    pub items: Vec<Item>,
    /// How many more the reply held.
    pub more: usize,
}

impl Listed {
    /// The kept item `id`.
    #[must_use]
    pub fn get(&self, id: i64) -> Option<&Item> {
        self.items.iter().find(|item| item.id == id)
    }
}

/// Reads a `bots.inbox_list` reply; items that cannot be read are left out.
///
/// # Errors
///
/// Returns the decode error when the reply has no `items` list.
pub fn parse_list(reply: &Value) -> Result<Listed, String> {
    let Some(values) = reply.get("items").and_then(Value::as_array) else {
        return Err("decode: bots.inbox_list has no items".to_owned());
    };
    let mut items: Vec<Item> = values.iter().filter_map(Item::from_value).collect();
    items.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.id.cmp(&a.id)));
    let more = items.len().saturating_sub(MAX_ITEMS);
    items.truncate(MAX_ITEMS);
    Ok(Listed { items, more })
}

/// Reads the item of a `bots.inbox_show` or `bots.inbox_done` reply.
///
/// # Errors
///
/// Returns the decode error when the reply holds no readable item.
pub fn parse_item(reply: &Value) -> Result<Item, String> {
    reply
        .get("item")
        .and_then(Item::from_value)
        .ok_or_else(|| "decode: the reply holds no Inbox item".to_owned())
}

/// Counts the open items of a `bots.inbox_list` reply for the badge.
///
/// Every entry counts, even one the list cannot read, as the phone badge does.
#[must_use]
pub fn open_count(reply: &Value) -> usize {
    reply
        .get("items")
        .and_then(Value::as_array)
        .map_or(0, Vec::len)
}

/// A daemon event that may change what the Inbox shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Signal {
    /// An item was added or changed.
    Item(i64),
    /// A wiki batch became ready or was decided, or the wiki synced (`None`).
    Wiki(Option<i64>),
    /// The daemon dropped events, so everything is read again.
    Missed,
}

/// Picks the Inbox events out of one event line.
#[must_use]
pub fn signal(line: &str) -> Option<Signal> {
    // Terminal and snapshot events are most lines; they are skipped without parsing.
    let wanted = line.contains("\"type\":\"inbox\"")
        || line.contains("\"type\":\"wiki")
        || line.contains("\"type\":\"missed\"");
    if !wanted {
        return None;
    }
    match serde_json::from_str(line).ok()? {
        Event::Inbox { id } => Some(Signal::Item(id)),
        Event::Wiki { batch, .. } => Some(Signal::Wiki(batch)),
        Event::WikiSynced { .. } => Some(Signal::Wiki(None)),
        Event::Missed => Some(Signal::Missed),
        _ => None,
    }
}

/// Words for a failed Inbox call.
#[must_use]
pub fn error_text(error: &ClientError) -> String {
    let ClientError::Rpc(rpc) = error else {
        return git_panel::error_text(error);
    };
    let known = match rpc.message.as_str() {
        errors::WIKI_FORBIDDEN | BOT_MEMORY_FORBIDDEN | errors::DECISION_FORBIDDEN => {
            Some(text::inbox::ERR_FORBIDDEN)
        }
        errors::WIKI_BATCH_PENDING => Some(text::inbox::ERR_BATCH_PENDING),
        errors::WIKI_BATCH_CLOSED => Some(text::inbox::ERR_BATCH_CLOSED),
        errors::WIKI_BATCH_NOT_FOUND => Some(text::inbox::ERR_BATCH_NOT_FOUND),
        errors::INBOX_NOT_FOUND => Some(text::inbox::ERR_ITEM_NOT_FOUND),
        errors::DECISION_CLOSED => Some(text::inbox::ERR_DECISION_CLOSED),
        errors::DECISION_CONFLICT => Some(text::inbox::DECISION_CHANGED),
        errors::DECISION_VERSION_REQUIRED => Some(text::inbox::ERR_DECISION_VERSION),
        errors::BOT_NOT_FOUND => Some(text::inbox::ERR_BOT_NOT_FOUND),
        _ => None,
    };
    if let Some(known) = known {
        return known.get().to_owned();
    }
    // Daemon rejections carry the code as the message and the reason in `detail`.
    rpc.data
        .as_ref()
        .and_then(|data| data.get("detail"))
        .and_then(Value::as_str)
        .map_or_else(|| git_panel::error_text(error), str::to_owned)
}

/// The stable error code of a daemon rejection, if any.
#[must_use]
pub fn error_code(error: &ClientError) -> Option<&str> {
    match error {
        ClientError::Rpc(rpc) => Some(rpc.message.as_str()),
        _ => None,
    }
}

/// Cuts `text` to `max` characters.
#[must_use]
pub fn cut(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((end, _)) => text.get(..end).unwrap_or(text).to_owned(),
        None => text.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::rpc::RpcError;
    use serde_json::json;

    use super::*;

    fn item(value: &Value) -> Item {
        Item::from_value(value).unwrap()
    }

    fn rpc(code: &str, detail: Option<&str>) -> ClientError {
        ClientError::Rpc(RpcError {
            code: -32003,
            message: code.to_owned(),
            data: detail.map(|detail| json!({ "detail": detail })),
        })
    }

    #[test]
    fn 항목은_모르는_종류도_읽고_id나_종류가_없으면_뺀다() {
        let read = item(&json!({
            "id": 3, "kind": "from_the_future", "title": "t", "body": "b",
            "created_at": 5, "bot": "helper", "wiki_edit_id": "e1", "extra": true,
        }));
        assert_eq!(read.kind, "from_the_future");
        assert_eq!(read.known_kind(), None);
        assert_eq!(read.bot.as_deref(), Some("helper"));
        assert_eq!(read.wiki_edit_id.as_deref(), Some("e1"));
        assert_eq!(kind_label("from_the_future"), "from_the_future");
        assert!(Item::from_value(&json!({"kind": "notify"})).is_none());
        assert!(Item::from_value(&json!({"id": 1})).is_none());
        let long = item(&json!({"id": 1, "kind": "notify", "title": "가".repeat(300)}));
        assert_eq!(long.title.chars().count(), MAX_TITLE_CHARS);
    }

    #[test]
    fn 목록은_새것부터_정렬하고_상한을_넘으면_센다() {
        let reply = json!({"items": [
            {"id": 1, "kind": "notify", "title": "a", "body": "", "created_at": 10},
            {"id": 2, "kind": "notify", "title": "b", "body": "", "created_at": 30},
            {"id": 3, "kind": "notify", "title": "c", "body": "", "created_at": 30},
            {"kind": "notify"},
        ]});
        let listed = parse_list(&reply).unwrap();
        let ids: Vec<i64> = listed.items.iter().map(|item| item.id).collect();
        assert_eq!(ids, [3, 2, 1]);
        assert_eq!(listed.more, 0);
        assert_eq!(open_count(&reply), 4);
        let many: Vec<Value> = (0..520)
            .map(|id| json!({"id": id, "kind": "notify", "created_at": id}))
            .collect();
        let listed = parse_list(&json!({ "items": many })).unwrap();
        assert_eq!((listed.items.len(), listed.more), (MAX_ITEMS, 20));
        assert!(parse_list(&json!({})).is_err());
        assert_eq!(
            parse_item(&json!({"item": {"id": 9, "kind": "decision"}}))
                .unwrap()
                .id,
            9
        );
        assert!(parse_item(&json!({})).is_err());
    }

    #[test]
    fn 검토_항목은_검토_id가_있을_때만_검토를_연다() {
        let base = |kind: &str| item(&json!({"id": 1, "kind": kind}));
        let mut batch = base("wiki_batch");
        assert_eq!(batch.detail(), Detail::Summary { done: false });
        batch.wiki_batch = Some(7);
        assert_eq!(batch.detail(), Detail::WikiBatch(7));
        assert_eq!(base("bot_memory").detail(), Detail::BotMemory);
        let mut broken = base("bot_memory_broken");
        assert_eq!(broken.detail(), Detail::Summary { done: false });
        broken.bot = Some("helper".into());
        assert_eq!(broken.detail(), Detail::BotMemoryBroken("helper".into()));
        let mut decision = base("decision");
        assert_eq!(decision.detail(), Detail::Summary { done: false });
        decision.decision_id = Some(4);
        assert_eq!(decision.detail(), Detail::Decision(4));
    }

    #[test]
    fn 사본_편집과_알림은_완료_전까지만_동작을_보인다() {
        let base = |kind: &str| item(&json!({"id": 1, "kind": kind}));
        let mut conflict = base("wiki_conflict");
        conflict.wiki_edit_id = Some("12".into());
        assert_eq!(conflict.detail(), Detail::WikiEdit("12".into()));
        assert!(conflict.needs_review());
        conflict.done_at = Some(9);
        assert_eq!(conflict.detail(), Detail::Summary { done: false });
        let mut notice = base("notify");
        assert_eq!(notice.detail(), Detail::Summary { done: true });
        assert!(!notice.needs_review());
        notice.done_at = Some(9);
        assert_eq!(notice.detail(), Detail::Summary { done: false });
        assert!(base("decision").needs_review());
        assert!(!base("job_failed").needs_review());
    }

    #[test]
    fn 참조와_머리_줄은_봇과_번호를_잇는다() {
        let read = item(&json!({
            "id": 1, "kind": "ticket_blocked", "bot": "helper", "ticket_id": 4,
            "job_id": 5, "message_id": 6, "created_at": 0,
        }));
        assert_eq!(
            read.references(),
            ["봇 helper", "티켓 #4", "작업 #5", "메시지 #6"]
        );
        assert_eq!(read.meta(3 * 60_000), "티켓 막힘 · 봇 helper · 3m 전");
    }

    #[test]
    fn 쓰기_인자는_사용자_키를_쓴다() {
        let params = serde_json::to_value(item_params(7, "k1".into())).unwrap();
        assert_eq!(
            params,
            json!({"key": {"caller": {"terminal": 0}, "request_id": "k1"}, "id": 7})
        );
        assert_eq!(
            serde_json::to_value(list_params(true)).unwrap(),
            json!({"include_done": true})
        );
        assert_ne!(request_id(), request_id());
        assert!(is_tab(TAB_ID));
        assert!(!is_tab("wiki:inbox:"));
    }

    #[test]
    fn 이벤트_줄에서_inbox와_위키_신호만_고른다() {
        assert_eq!(signal(r#"{"type":"inbox","id":4}"#), Some(Signal::Item(4)));
        assert_eq!(
            signal(r#"{"type":"wiki","kind":"applied","batch":7}"#),
            Some(Signal::Wiki(Some(7)))
        );
        assert_eq!(
            signal(r#"{"type":"wiki.synced","refs":[]}"#),
            Some(Signal::Wiki(None))
        );
        assert_eq!(signal(r#"{"type":"missed"}"#), Some(Signal::Missed));
        assert_eq!(signal(r#"{"type":"ticket","id":4}"#), None);
        assert_eq!(signal(r#"{"type":"layout","rev":2}"#), None);
        assert_eq!(signal("\"type\":\"inbox\" broken"), None);
    }

    #[test]
    fn 오류_코드는_문구로_바꾸고_모르는_코드는_사유를_보인다() {
        assert_eq!(
            error_text(&rpc(errors::WIKI_FORBIDDEN, None)),
            text::inbox::ERR_FORBIDDEN.ko
        );
        assert_eq!(
            error_text(&rpc(BOT_MEMORY_FORBIDDEN, None)),
            text::inbox::ERR_FORBIDDEN.ko
        );
        assert_eq!(
            error_text(&rpc(errors::WIKI_BATCH_PENDING, Some("x"))),
            text::inbox::ERR_BATCH_PENDING.ko
        );
        assert_eq!(
            error_text(&rpc(errors::DECISION_CONFLICT, None)),
            text::inbox::DECISION_CHANGED.ko
        );
        assert_eq!(
            error_text(&rpc("odd_code", Some("자세한 사유"))),
            "자세한 사유"
        );
        assert_eq!(error_text(&rpc("odd_code", None)), "odd_code");
        assert_eq!(error_code(&rpc("odd_code", None)), Some("odd_code"));
        assert_eq!(error_code(&ClientError::Timeout), None);
    }
}
