//! Wiki RPC methods and wire payloads.

use serde::{Deserialize, Serialize};

use crate::api::Empty;
use crate::hosts::ListenerState;
use crate::orch::{Caller, RequestKey};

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
/// RPC method for reading the curator and its epoch.
pub const WIKI_CURATOR_SHOW: &str = "wiki.curator_show";
/// RPC method for transferring curation to another host.
pub const WIKI_CURATOR_HANDOVER: &str = "wiki.curator_handover";
/// RPC method for taking over from an unreachable curator.
pub const WIKI_CURATOR_TAKEOVER: &str = "wiki.curator_takeover";
/// RPC method for reading local shared wiki status.
pub const WIKI_SHARE_STATUS: &str = "wiki.share_status";
/// RPC method for making the local wiki the first shared wiki.
pub const WIKI_SHARE_INIT: &str = "wiki.share_init";
/// RPC method for joining an existing shared wiki.
pub const WIKI_SHARE_JOIN: &str = "wiki.share_join";
/// RPC method for disabling local sharing.
pub const WIKI_SHARE_LEAVE: &str = "wiki.share_leave";
/// RPC method for resolving a rejected local edit to a replica.
pub const WIKI_EDIT_RESOLVE: &str = "wiki.edit_resolve";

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
    /// The change was forwarded and is awaiting its host's decision.
    Forwarded,
}

/// Wiki branch a page belongs to.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Branch {
    /// Shared wiki pages.
    #[default]
    Shared,
    /// Pages owned by one participating host.
    Host {
        /// Name of the host whose pages are selected.
        name: String,
    },
}

impl Branch {
    fn is_shared(&self) -> bool {
        matches!(self, Self::Shared)
    }
}

/// Where the batch change is applied.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeScope {
    /// The shared wiki, written by the curator.
    #[default]
    Shared,
    /// A host wiki, written by the specified host.
    Host,
}

impl ChangeScope {
    fn is_shared(&self) -> bool {
        matches!(self, Self::Shared)
    }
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
    /// Optional host name hint for curation.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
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
pub struct ListParams {
    /// Branch to list, defaulting to the shared wiki.
    #[serde(default, skip_serializing_if = "Branch::is_shared")]
    pub branch: Branch,
}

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
    /// Branch to read, defaulting to the shared wiki.
    #[serde(default, skip_serializing_if = "Branch::is_shared")]
    pub branch: Branch,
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
    /// Branch containing the matching page.
    #[serde(default, skip_serializing_if = "Branch::is_shared")]
    pub branch: Branch,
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
    /// Page path under `pages/` or `hosts/<host-name>/pages/`.
    pub path: String,
    /// Operation the change performs.
    pub op: ChangeOp,
    /// Why the change was proposed.
    pub reason: String,
    /// Current decision for the change.
    pub decision: Decision,
    /// Unified diff against the current file.
    pub diff: String,
    /// Whether the change targets the shared wiki or one host's wiki.
    #[serde(default, skip_serializing_if = "ChangeScope::is_shared")]
    pub scope: ChangeScope,
    /// Host name for a host-scoped change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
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

/// Parameters for `wiki.curator_show`.
pub type CuratorShowParams = Empty;

/// Current curator and the epoch of its appointment.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct CuratorShowResult {
    /// Stable identifier of the curator.
    pub host_id: String,
    /// Display name of the curator.
    pub host_name: String,
    /// Monotonically increasing curator epoch.
    pub epoch: u64,
}

/// Parameters for `wiki.curator_handover`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct CuratorHandoverParams {
    /// Stable identifier of the proposed curator.
    pub to: String,
    /// Return pending material to the queue before handing over.
    #[serde(default)]
    pub drop_pending: bool,
    /// Calling terminal, when invoked from a terminal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caller: Option<Caller>,
}

/// Curator state after handing over.
pub type CuratorHandoverResult = CuratorShowResult;

/// Parameters for `wiki.curator_takeover`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct CuratorTakeoverParams {
    /// Explicit confirmation from the user.
    pub confirm: bool,
    /// Calling terminal, when invoked from a terminal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caller: Option<Caller>,
}

/// Curator state after taking over.
pub type CuratorTakeoverResult = CuratorShowResult;

/// Parameters for `wiki.share_status`.
pub type ShareStatusParams = Empty;

/// Local view of shared wiki synchronization and pending review.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct ShareStatus {
    /// Whether the local daemon participates in a shared wiki.
    pub enabled: bool,
    /// Stable identifier of the curator, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub curator_id: Option<String>,
    /// Display name of the curator, when known.
    pub curator_name: Option<String>,
    /// Last direct observation of the curator in Unix milliseconds.
    pub curator_last_seen_at: Option<i64>,
    /// Latest pending review observed directly from the curator.
    pub pending_batch: Option<PendingBatchHint>,
}

/// Pending review observed directly from the curator.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PendingBatchHint {
    /// Pending batch identifier on the curator.
    pub id: i64,
    /// Observation time in Unix milliseconds.
    pub as_of: i64,
}

/// Result of `wiki.share_status`.
pub type ShareStatusResult = ShareStatus;

/// Parameters for `wiki.share_init`.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct ShareInitParams {
    /// Calling terminal, when invoked from a terminal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caller: Option<Caller>,
}

/// Result of enabling sharing as the first host.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ShareInitResult {
    /// Shared wiki status after initialization.
    pub status: ShareStatus,
    /// Local listener state for connection setup guidance.
    pub listener: ListenerState,
}

/// Parameters for `wiki.share_join`.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct ShareJoinParams {
    /// Preview the migration without changing local wiki data.
    #[serde(default)]
    pub dry_run: bool,
    /// Return pending material to the queue before joining.
    #[serde(default)]
    pub drop_pending: bool,
    /// Calling terminal, when invoked from a terminal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caller: Option<Caller>,
}

/// Page and material actions required to join a shared wiki.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct JoinPlan {
    /// Pages to add to the shared wiki.
    pub add: Vec<String>,
    /// Pages identical to the shared versions.
    pub same: Vec<String>,
    /// Pages to combine through a migration batch.
    pub merge: Vec<String>,
    /// Raw source paths to forward.
    pub raw_to_outbox: Vec<String>,
    /// Number of local notes to forward.
    pub notes_to_outbox: usize,
}

/// Result of joining or previewing a join.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ShareJoinResult {
    /// Planned or performed migration actions.
    pub plan: JoinPlan,
    /// Current status, which a dry run leaves unchanged.
    pub status: ShareStatus,
    /// Local listener state for connection setup guidance.
    pub listener: ListenerState,
}

/// Parameters for `wiki.share_leave`.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct ShareLeaveParams {
    /// Calling terminal, when invoked from a terminal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caller: Option<Caller>,
}

/// Shared wiki status after leaving.
pub type ShareLeaveResult = ShareStatus;

/// User decision about a local edit that the owner rejected.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EditResolveChoice {
    /// Keep the local edit.
    Keep,
    /// Restore the owner's version.
    Revert,
}

/// Parameters for `wiki.edit_resolve`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct EditResolveParams {
    /// Identifier of the local edit.
    pub id: String,
    /// How to resolve the local edit.
    pub choice: EditResolveChoice,
    /// Calling terminal, when invoked from a terminal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caller: Option<Caller>,
}

/// Successful edit resolution acknowledgement.
pub type EditResolveResult = Empty;

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::api::Event;

    #[test]
    fn batch_change_defaults_to_shared_scope() {
        let json = json!({
            "path": "pages/old.md",
            "op": "create",
            "reason": "new note",
            "decision": "pending",
            "diff": ""
        });
        let change: BatchChange = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(change.scope, ChangeScope::Shared);
        assert_eq!(change.host, None);
        assert_eq!(serde_json::to_value(change).unwrap(), json);
    }

    #[test]
    fn note_params_without_host_parses() {
        let json = json!({
            "key": {"caller": {"terminal": 1}, "request_id": "r"},
            "body": "legacy note"
        });
        let note: NoteParams = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(note.host, None);
        assert_eq!(serde_json::to_value(note).unwrap(), json);
    }

    #[test]
    fn legacy_branch_defaults_to_shared() {
        let json = json!({"path": "pages/old.md", "hash_only": false});
        let show: ShowParams = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(show.branch, Branch::Shared);
        assert_eq!(serde_json::to_value(show).unwrap(), json);
        let json = json!({"path": "pages/old.md", "title": "Old", "snippet": "Old"});
        let hit: SearchHit = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(hit.branch, Branch::Shared);
        assert_eq!(serde_json::to_value(hit).unwrap(), json);
        let list: ListParams = serde_json::from_value(json!({})).unwrap();
        assert_eq!(list.branch, Branch::Shared);
        assert_eq!(serde_json::to_value(list).unwrap(), json!({}));
    }

    #[test]
    fn share_status_without_curator_id_parses() {
        let json = json!({
            "enabled": true,
            "curator_name": "laptop",
            "curator_last_seen_at": 100,
            "pending_batch": {"id": 4, "as_of": 100}
        });
        let status: ShareStatus = serde_json::from_value(json).unwrap();
        assert_eq!(status.curator_id, None);
        assert_eq!(status.pending_batch.unwrap().as_of, 100);
    }

    #[test]
    fn shared_wiki_events_use_rpc_event_names() {
        assert_eq!(
            serde_json::to_value(Event::HostsChanged).unwrap(),
            json!({"type": "hosts.changed"})
        );
        assert_eq!(
            serde_json::to_value(Event::WikiSynced {
                refs: vec!["refs/heads/main".into()]
            })
            .unwrap(),
            json!({"type": "wiki.synced", "refs": ["refs/heads/main"]})
        );
    }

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
                    scope: ChangeScope::Shared,
                    host: None,
                },
                BatchChange {
                    path: "b.md".into(),
                    op: ChangeOp::Update,
                    reason: "later".into(),
                    decision: Decision::Pending,
                    scope: ChangeScope::Shared,
                    host: None,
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
