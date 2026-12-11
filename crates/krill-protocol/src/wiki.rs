//! Wiki RPC methods and wire payloads.

use serde::{Deserialize, Serialize};

use crate::orch::RequestKey;

/// RPC method for appending a quick note to the wiki inbox.
pub const WIKI_NOTE: &str = "wiki.note";
/// RPC method for adding a raw source.
pub const WIKI_ADD: &str = "wiki.add";
/// RPC method for listing wiki pages.
pub const WIKI_LIST: &str = "wiki.list";
/// RPC method for reading one wiki page.
pub const WIKI_SHOW: &str = "wiki.show";
/// RPC method for searching the wiki.
pub const WIKI_SEARCH: &str = "wiki.search";
/// RPC method for proposing a change batch.
pub const WIKI_PROPOSE: &str = "wiki.propose";
/// RPC method for showing a change batch.
pub const WIKI_BATCH_SHOW: &str = "wiki.batch_show";
/// RPC method for applying a change batch.
pub const WIKI_BATCH_APPLY: &str = "wiki.batch_apply";
/// RPC method for rejecting a change batch.
pub const WIKI_BATCH_REJECT: &str = "wiki.batch_reject";

/// Largest raw source the daemon stores, in bytes; larger sources get `wiki_too_large`.
///
/// Sent as base64 inside a `wiki.add` request, this many bytes become 16,000,000 characters,
/// which leaves room for the rest of the request within one 16 MiB RPC frame.
pub const MAX_RAW_BYTES: usize = 12_000_000;

/// Largest note body the daemon stores, in bytes; larger notes get `wiki_too_large`.
pub const MAX_NOTE_BYTES: usize = 16 << 10;

/// Kind of a raw wiki source.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RawKind {
    /// File contents sent as base64.
    File,
    /// A URL to fetch.
    Url,
    /// Inline text.
    Text,
}

/// Operation a change applies to a page.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeOp {
    /// Create a new page.
    Create,
    /// Replace an existing page.
    Update,
    /// Remove a page.
    Delete,
}

/// Outcome decided for one change.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Decision {
    /// The batch is still waiting for review, so nothing is decided yet.
    Pending,
    /// The change was applied.
    Applied,
    /// The reviewer excluded the change.
    Excluded,
    /// The page changed since the proposal.
    Conflict,
}

/// Which kind of material a batch dismisses.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MaterialKind {
    /// A note left by a bot or the user.
    Note,
    /// A raw source the user added.
    Raw,
}

/// A note or raw source a batch proposes to drop instead of putting it on a page.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Dismissed {
    /// Which kind of material it is.
    pub kind: MaterialKind,
    /// Note or source identifier.
    pub id: i64,
    /// First non-empty line of the note, or the source's name, cut to 200 characters.
    pub first_line: String,
}

/// Lifecycle state of a change batch.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum BatchStatus {
    /// Waiting for review.
    Pending,
    /// Every change was applied.
    Applied,
    /// Some changes were applied.
    Partial,
    /// The batch was rejected.
    Rejected,
}

/// Wire payload for `wiki.note`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct NoteParams {
    /// Mutation identity.
    pub key: RequestKey,
    /// Note text.
    pub body: String,
}

/// Result of `wiki.note`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct NoteResult {
    /// Identifier of the stored note.
    pub id: String,
    /// Suggested next step for the caller.
    pub next: Option<String>,
}

/// Wire payload for `wiki.add`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct AddParams {
    /// Mutation identity.
    pub key: RequestKey,
    /// Source kind.
    pub kind: RawKind,
    /// Display name of the source.
    pub name: String,
    /// Base64 file contents for `file` sources.
    pub content_b64: Option<String>,
    /// URL for `url` sources.
    pub url: Option<String>,
    /// Inline text for `text` sources.
    pub text: Option<String>,
}

/// Result of `wiki.add`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct AddResult {
    /// Identifier of the stored source.
    pub id: String,
    /// Wiki-relative path of the stored source.
    pub path: String,
    /// Suggested next step for the caller.
    pub next: Option<String>,
}

/// Wire payload for `wiki.list`.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct ListParams {}

/// One page entry in a listing.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PageSummary {
    /// Wiki-relative page path.
    pub path: String,
    /// Page title.
    pub title: String,
    /// One-line summary.
    pub summary: String,
}

/// Result of `wiki.list`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ListResult {
    /// Pages in path order.
    pub pages: Vec<PageSummary>,
    /// Batch waiting for review, if any.
    pub pending_batch: Option<i64>,
    /// Suggested next step for the caller.
    pub next: Option<String>,
}

/// Wire payload for `wiki.show`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ShowParams {
    /// Wiki-relative page path.
    pub path: String,
    /// Return only the content hash.
    pub hash_only: bool,
}

/// Result of `wiki.show`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ShowResult {
    /// Wiki-relative page path.
    pub path: String,
    /// Page content, absent when only the hash was requested.
    pub content: Option<String>,
    /// Content hash.
    pub hash: Option<String>,
    /// Suggested next step for the caller.
    pub next: Option<String>,
}

/// Wire payload for `wiki.search`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SearchParams {
    /// Search query.
    pub query: String,
    /// Maximum number of hits.
    pub limit: u32,
}

/// One search hit.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SearchHit {
    /// Wiki-relative page path.
    pub path: String,
    /// Page title.
    pub title: String,
    /// Matching excerpt.
    pub snippet: String,
}

/// Result of `wiki.search`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SearchResult {
    /// Hits in rank order.
    pub hits: Vec<SearchHit>,
    /// Suggested next step for the caller.
    pub next: Option<String>,
}

/// Wire payload for `wiki.propose`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ProposeParams {
    /// Mutation identity.
    pub key: RequestKey,
    /// Batch file contents as JSON.
    pub batch: String,
}

/// Result of `wiki.propose`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ProposeResult {
    /// Identifier of the stored batch.
    pub batch: i64,
    /// Number of changes in the batch.
    pub changes: u32,
    /// Number of notes and sources the batch proposes to drop.
    #[serde(default)]
    pub dismissed: u32,
    /// Suggested next step for the caller.
    pub next: Option<String>,
}

/// Wire payload for `wiki.batch_show`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct BatchShowParams {
    /// Batch identifier.
    pub id: i64,
}

/// One change in a batch, with its diff against the current file.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct BatchChange {
    /// Wiki-relative page path.
    pub path: String,
    /// Operation the change performs.
    pub op: ChangeOp,
    /// Why the change was proposed.
    pub reason: String,
    /// Current decision for the change.
    pub decision: Decision,
    /// Unified diff against the current file.
    pub diff: String,
}

/// Result of `wiki.batch_show`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct BatchShowResult {
    /// Batch identifier.
    pub id: i64,
    /// Batch lifecycle state.
    pub status: BatchStatus,
    /// Changes in the batch.
    pub changes: Vec<BatchChange>,
    /// Notes and sources the batch proposes to drop; approving the batch drops them all.
    #[serde(default)]
    pub dismiss: Vec<Dismissed>,
    /// Suggested next step for the caller.
    pub next: Option<String>,
}

/// Wire payload for `wiki.batch_apply`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BatchApplyParams {
    /// Mutation identity.
    pub key: RequestKey,
    /// Batch identifier.
    pub id: i64,
    /// Paths excluded from the apply.
    pub exclude: Vec<String>,
}

/// Result of `wiki.batch_apply`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct BatchApplyResult {
    /// Batch state after applying.
    pub status: BatchStatus,
    /// Number of applied changes.
    pub applied: u32,
    /// Number of excluded changes.
    pub excluded: u32,
    /// Number of conflicting changes.
    pub conflict: u32,
    /// Number of notes and sources dropped as the batch proposed.
    #[serde(default)]
    pub dismissed: u32,
    /// Commit created for the applied changes, if any.
    pub commit: Option<String>,
    /// Suggested next step for the caller.
    pub next: Option<String>,
}

/// Wire payload for `wiki.batch_reject`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BatchRejectParams {
    /// Mutation identity.
    pub key: RequestKey,
    /// Batch identifier.
    pub id: i64,
}

/// Result of `wiki.batch_reject`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct BatchRejectResult {
    /// Suggested next step for the caller.
    pub next: Option<String>,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::api::Event;

    #[test]
    fn payloads_round_trip_json() {
        let apply = BatchApplyResult {
            status: BatchStatus::Partial,
            applied: 2,
            excluded: 1,
            conflict: 0,
            dismissed: 1,
            commit: Some("abc".into()),
            next: None,
        };
        let value = serde_json::to_value(&apply).unwrap();
        assert_eq!(value["status"], "partial");
        let back: BatchApplyResult = serde_json::from_value(value).unwrap();
        assert_eq!(back, apply);

        let show = BatchShowResult {
            id: 3,
            status: BatchStatus::Pending,
            changes: vec![
                BatchChange {
                    path: "a.md".into(),
                    op: ChangeOp::Create,
                    reason: "new".into(),
                    decision: Decision::Conflict,
                    diff: "+x".into(),
                },
                BatchChange {
                    path: "b.md".into(),
                    op: ChangeOp::Update,
                    reason: "later".into(),
                    decision: Decision::Pending,
                    diff: String::new(),
                },
            ],
            dismiss: vec![Dismissed {
                kind: MaterialKind::Note,
                id: 4,
                first_line: "ok".into(),
            }],
            next: None,
        };
        let value = serde_json::to_value(&show).unwrap();
        assert_eq!(
            value["dismiss"][0],
            json!({"kind": "note", "id": 4, "first_line": "ok"})
        );
        assert_eq!(value["changes"][0]["op"], "create");
        assert_eq!(value["changes"][0]["decision"], "conflict");
        assert_eq!(value["changes"][1]["decision"], "pending");
        let back: BatchShowResult = serde_json::from_value(value).unwrap();
        assert_eq!(back, show);

        let add: AddParams = serde_json::from_value(json!({
            "key": {"caller": {"terminal": 1}, "request_id": "r"},
            "kind": "url", "name": "n", "content_b64": null,
            "url": "https://x", "text": null
        }))
        .unwrap();
        assert_eq!(add.kind, RawKind::Url);
        assert_eq!(WIKI_BATCH_APPLY, "wiki.batch_apply");
    }

    #[test]
    fn largest_raw_source_fits_one_frame() {
        use crate::orch::{Caller, RequestKey};
        use crate::rpc::Request;
        use crate::wire::{Frame, Kind, MAX_PAYLOAD, encode};

        // Base64 of MAX_RAW_BYTES bytes, as the CLI and the app send it.
        let encoded = "A".repeat(MAX_RAW_BYTES.div_ceil(3) * 4);
        let params = AddParams {
            key: RequestKey {
                caller: Caller { terminal: u32::MAX },
                request_id: "f".repeat(36),
                replay_only: false,
            },
            kind: RawKind::File,
            // The longest file name macOS and Windows allow, in its widest UTF-8 form.
            name: "가".repeat(255),
            content_b64: Some(encoded),
            url: None,
            text: None,
        };
        let request = Request {
            id: u64::MAX,
            method: WIKI_ADD.to_owned(),
            params: serde_json::to_value(&params).unwrap(),
        };
        let payload = serde_json::to_vec(&request).unwrap();
        assert!(payload.len() <= MAX_PAYLOAD, "{}", payload.len());
        let frame = encode(&Frame {
            channel: 0,
            kind: Kind::Data,
            payload,
        });
        assert!(frame.is_ok());
    }

    #[test]
    fn wiki_event_serializes_with_kind_tag() {
        for kind in ["batch_ready", "applied", "rejected"] {
            let event = Event::Wiki {
                kind: kind.into(),
                batch: Some(7),
            };
            let value = serde_json::to_value(&event).unwrap();
            assert_eq!(value, json!({"type": "wiki", "kind": kind, "batch": 7}));
            let back: Event = serde_json::from_value(value).unwrap();
            assert_eq!(back, event);
        }
    }
}
