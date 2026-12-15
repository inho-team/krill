//! Editor documents, file reads and git diffs exported to Flutter.

use anyhow::Result;
use krill_protocol::editor::{
    DOC_CHANGE, DOC_CLOSE, DOC_LEASE, DOC_OPEN, DOC_REVERT, DOC_SAVE, DocChangeParams,
    DocKeyParams, DocLeaseResult, DocPathParams, DocTextResult, DocVersionResult, EditKey, FS_READ,
    FsReadParams, HashResult, Holder,
};
use krill_protocol::git::{GIT_DIFF, GitDiffParams};
use krill_protocol::text::{Change, Position, Range};
use serde::{Deserialize, Serialize};

use crate::api::rpc::{typed_call, typed_call_unit};
use crate::api::session::Session;

/// Identity of a connection that can hold an editing lease.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HolderView {
    /// Decimal connection identifier.
    pub conn: String,
    /// Device identifier, or `"local"` for a local connection.
    pub device: String,
}

impl From<Holder> for HolderView {
    fn from(holder: Holder) -> Self {
        Self {
            conn: holder.conn,
            device: holder.device,
        }
    }
}

/// Zero-based document location in UTF-16 columns.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct TextPosView {
    /// Document line.
    pub line: u32,
    /// Column in UTF-16 code units.
    pub character: u32,
}

/// Half-open document range.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct TextRangeView {
    /// Inclusive start.
    pub start: TextPosView,
    /// Exclusive end.
    pub end: TextPosView,
}

/// Replacement for a range, or for the whole document without a range.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TextChangeView {
    /// Range to replace, or none to replace the entire document.
    pub range: Option<TextRangeView>,
    /// Replacement text.
    pub text: String,
}

impl From<TextChangeView> for Change {
    fn from(change: TextChangeView) -> Self {
        let position = |at: TextPosView| Position {
            line: at.line,
            character: at.character,
        };
        Self {
            range: change.range.map(|range| Range {
                start: position(range.start),
                end: position(range.end),
            }),
            text: change.text,
        }
    }
}

impl From<Change> for TextChangeView {
    fn from(change: Change) -> Self {
        let position = |at: Position| TextPosView {
            line: at.line,
            character: at.character,
        };
        Self {
            range: change.range.map(|range| TextRangeView {
                start: position(range.start),
                end: position(range.end),
            }),
            text: change.text,
        }
    }
}

/// Current document on open or resynchronization.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DocOpenView {
    /// Canonical daemon path, or empty when the daemon did not send one.
    pub path: String,
    /// Document version.
    pub version: i64,
    /// Current document text.
    pub text: String,
    /// Last known disk hash, if available.
    pub disk_hash: Option<String>,
    /// Whether the disk contents differ from the buffer's save base, or
    /// `None` from a daemon that predates the field.
    pub disk_changed: Option<bool>,
    /// Whether the buffer has unsaved changes.
    pub dirty: bool,
    /// Current editing lease holder, if any.
    pub lease: Option<HolderView>,
    /// Identity of the calling connection.
    pub you: HolderView,
    /// Whether the file is read-only in the editor.
    pub read_only: bool,
}

/// The `doc.open` reply, read as leniently as the Dart parser read it.
///
/// Unlike `DocOpenResult`, a missing `disk_changed` stays `None` so the
/// screen can infer it, `path` may be `null`, and `disk_status` (which no
/// screen reads) is ignored, so a future kind does not fail the open.
#[derive(Deserialize)]
struct DocOpenReply {
    #[serde(default)]
    path: Option<String>,
    version: i64,
    text: String,
    disk_hash: Option<String>,
    disk_changed: Option<bool>,
    dirty: bool,
    lease: Option<Holder>,
    you: Holder,
    read_only: bool,
}

impl From<DocOpenReply> for DocOpenView {
    fn from(result: DocOpenReply) -> Self {
        Self {
            path: result.path.unwrap_or_default(),
            version: result.version,
            text: result.text,
            disk_hash: result.disk_hash,
            disk_changed: result.disk_changed,
            dirty: result.dirty,
            lease: result.lease.map(HolderView::from),
            you: result.you.into(),
            read_only: result.read_only,
        }
    }
}

/// Document state returned when the caller takes the editing lease.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DocLeaseView {
    /// Document version.
    pub version: i64,
    /// Current document text.
    pub text: String,
    /// Identity of the calling connection.
    pub you: HolderView,
}

/// Document version returned after a change.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DocVersionView {
    /// Document version.
    pub version: i64,
}

/// Disk hash returned after a save.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HashView {
    /// Lowercase SHA-256 hash of the file bytes.
    pub hash: String,
}

/// Document version and text returned after a revert.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DocTextView {
    /// Document version.
    pub version: i64,
    /// Current document text.
    pub text: String,
}

/// File contents read from the daemon's machine.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct FsReadView {
    /// File contents, or none when the file is binary.
    pub text: Option<String>,
    /// Lowercase SHA-256 hash of the file bytes, if the daemon sent one.
    ///
    /// Optional because the diff screen reads only `text`; the save conflict
    /// screen, which needs the hash, fails without it as the old Dart cast did.
    pub hash: Option<String>,
}

/// A bounded single-file diff.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct GitDiffView {
    /// Plain Git patch text or Git's binary-file notice.
    #[serde(default)]
    pub text: String,
    /// Whether Git identified the file as binary.
    #[serde(default)]
    pub binary: bool,
    /// Whether the patch reached an output limit.
    #[serde(default)]
    pub truncated: bool,
}

fn edit_key(request_id: String) -> EditKey {
    EditKey { request_id }
}

fn change_params(
    request_id: String,
    path: String,
    version: i64,
    changes: Vec<TextChangeView>,
) -> DocChangeParams {
    DocChangeParams {
        key: edit_key(request_id),
        path,
        version,
        changes: changes.into_iter().map(Change::from).collect(),
    }
}

/// `doc.save` parameters that omit an absent `base_hash` and a false
/// `expect_missing`, as the Dart request did.
///
/// The daemon keys its retry receipt on the exact parameters, so a request
/// must keep the shape older apps send under the same key.
#[derive(Serialize)]
struct SaveParams {
    key: EditKey,
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    base_hash: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    expect_missing: bool,
}

fn save_params(
    request_id: String,
    path: String,
    base_hash: Option<String>,
    expect_missing: bool,
) -> SaveParams {
    SaveParams {
        key: edit_key(request_id),
        path,
        base_hash,
        expect_missing,
    }
}

impl Session {
    /// Opens a document, or resynchronizes one that is already open.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the open.
    pub async fn doc_open(&self, path: String) -> Result<DocOpenView> {
        let result: DocOpenReply = typed_call(self, DOC_OPEN, &DocPathParams { path }).await?;
        Ok(result.into())
    }

    /// Closes a document for this connection.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the close.
    pub async fn doc_close(&self, path: String) -> Result<()> {
        typed_call_unit(self, DOC_CLOSE, &DocPathParams { path }).await
    }

    /// Takes the editing lease for a document.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon refuses the lease.
    pub async fn doc_lease(&self, request_id: String, path: String) -> Result<DocLeaseView> {
        let params = DocKeyParams {
            key: edit_key(request_id),
            path,
        };
        let result: DocLeaseResult = typed_call(self, DOC_LEASE, &params).await?;
        Ok(DocLeaseView {
            version: result.version,
            text: result.text,
            you: result.you.into(),
        })
    }

    /// Applies changes to a leased document.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the version is stale or the lease
    /// is not held.
    pub async fn doc_change(
        &self,
        request_id: String,
        path: String,
        version: i64,
        changes: Vec<TextChangeView>,
    ) -> Result<DocVersionView> {
        let params = change_params(request_id, path, version, changes);
        let result: DocVersionResult = typed_call(self, DOC_CHANGE, &params).await?;
        Ok(DocVersionView {
            version: result.version,
        })
    }

    /// Saves a leased document to disk.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the disk hash conflicts or the
    /// lease is not held.
    pub async fn doc_save(
        &self,
        request_id: String,
        path: String,
        base_hash: Option<String>,
        expect_missing: bool,
    ) -> Result<HashView> {
        let params = save_params(request_id, path, base_hash, expect_missing);
        let result: HashResult = typed_call(self, DOC_SAVE, &params).await?;
        Ok(HashView { hash: result.hash })
    }

    /// Restores a document buffer from disk.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the revert.
    pub async fn doc_revert(&self, request_id: String, path: String) -> Result<DocTextView> {
        let params = DocKeyParams {
            key: edit_key(request_id),
            path,
        };
        let result: DocTextResult = typed_call(self, DOC_REVERT, &params).await?;
        Ok(DocTextView {
            version: result.version,
            text: result.text,
        })
    }

    /// Reads a file on the daemon's machine.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the file cannot be read.
    pub async fn fs_read(&self, path: String) -> Result<FsReadView> {
        typed_call(self, FS_READ, &FsReadParams { path }).await
    }

    /// Reads one file's diff in a working tree.
    ///
    /// With `staged` the index is compared to HEAD, otherwise the working
    /// copy to the index.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn git_diff(&self, path: String, file: String, staged: bool) -> Result<GitDiffView> {
        typed_call(self, GIT_DIFF, &GitDiffParams { path, file, staged }).await
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn pos(line: u32, character: u32) -> TextPosView {
        TextPosView { line, character }
    }

    #[test]
    fn doc_change_params_wire_shape() {
        let ranged = TextChangeView {
            range: Some(TextRangeView {
                start: pos(0, 1),
                end: pos(2, 3),
            }),
            text: "a".into(),
        };
        let whole = TextChangeView {
            range: None,
            text: "b".into(),
        };
        let params = change_params("r1".into(), "/f".into(), 4, vec![ranged, whole]);
        assert_eq!(
            serde_json::to_value(params).unwrap(),
            json!({
                "key": {"request_id": "r1"},
                "path": "/f",
                "version": 4,
                "changes": [
                    {"range": {"start": {"line": 0, "character": 1},
                               "end": {"line": 2, "character": 3}}, "text": "a"},
                    {"text": "b"},
                ],
            })
        );
    }

    #[test]
    fn doc_save_params_wire_shape() {
        let plain = save_params("r2".into(), "/f".into(), None, false);
        assert_eq!(
            serde_json::to_value(plain).unwrap(),
            json!({"key": {"request_id": "r2"}, "path": "/f"})
        );
        // The daemon still reads the short form.
        let read: krill_protocol::editor::DocSaveParams =
            serde_json::from_value(json!({"key": {"request_id": "r2"}, "path": "/f"})).unwrap();
        assert_eq!((read.base_hash, read.expect_missing), (None, false));
        let guarded = save_params("r3".into(), "/f".into(), Some("h".into()), true);
        assert_eq!(
            serde_json::to_value(guarded).unwrap(),
            json!({"key": {"request_id": "r3"}, "path": "/f",
                "base_hash": "h", "expect_missing": true})
        );
    }

    fn open_reply(extra: &[(&str, serde_json::Value)]) -> DocOpenView {
        let mut reply = json!({
            "path": "/f", "version": 2, "text": "t", "disk_hash": "h",
            "dirty": true, "lease": null,
            "you": {"conn": "1", "device": "local"}, "read_only": false,
        });
        for (key, value) in extra {
            reply[*key] = value.clone();
        }
        let reply: DocOpenReply = serde_json::from_value(reply).unwrap();
        DocOpenView::from(reply)
    }

    #[test]
    fn doc_open_keeps_a_missing_disk_changed_unknown() {
        // The screen infers it from `dirty` and the hash, as Dart did.
        assert_eq!(open_reply(&[]).disk_changed, None);
        assert_eq!(
            open_reply(&[("disk_changed", json!(null))]).disk_changed,
            None
        );
        assert_eq!(
            open_reply(&[("disk_changed", json!(true))]).disk_changed,
            Some(true)
        );
    }

    #[test]
    fn doc_open_reads_a_null_path_and_ignores_disk_status() {
        let view = open_reply(&[
            ("path", json!(null)),
            ("disk_status", json!({"kind": "later_kind"})),
        ]);
        assert_eq!(view.path, "");
        assert_eq!(view.version, 2);
    }

    #[test]
    fn fs_read_hash_is_optional_and_diff_defaults_like_dart() {
        let missing: FsReadView = serde_json::from_value(json!({"text": "x"})).unwrap();
        assert_eq!(missing.hash, None);
        let diff: GitDiffView = serde_json::from_value(json!({})).unwrap();
        assert_eq!(
            diff,
            GitDiffView {
                text: String::new(),
                binary: false,
                truncated: false,
            }
        );
    }
}
