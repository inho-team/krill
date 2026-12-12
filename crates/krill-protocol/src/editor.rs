//! Requests, results, and event payloads for the editor.

use serde::{Deserialize, Serialize};

use crate::text::Change;

/// Reads a file on the daemon's machine.
pub const FS_READ: &str = "fs.read";
/// Writes a file subject to a disk hash check.
pub const FS_WRITE: &str = "fs.write";
/// Opens or resynchronizes a document.
pub const DOC_OPEN: &str = "doc.open";
/// Closes a document for the calling connection.
pub const DOC_CLOSE: &str = "doc.close";
/// Applies changes to a leased document.
pub const DOC_CHANGE: &str = "doc.change";
/// Transfers the editing lease to the calling connection.
pub const DOC_LEASE: &str = "doc.lease";
/// Saves a leased document to disk.
pub const DOC_SAVE: &str = "doc.save";
/// Restores a document buffer from disk.
pub const DOC_REVERT: &str = "doc.revert";
/// Lists saved editor drafts for a local session.
pub const DOC_RECOVERY_LIST: &str = "doc.recovery.list";
/// Reads a saved editor draft without accessing or writing its original path.
pub const DOC_RECOVERY_READ: &str = "doc.recovery.read";
/// Applies a batch of file and text edits.
pub const EDIT_APPLY: &str = "edit.apply";
/// Starts a streaming text search.
pub const SEARCH_TEXT: &str = "search.text";
/// Cancels a text search.
pub const SEARCH_CANCEL: &str = "search.cancel";
/// Lists searchable file paths under a root.
pub const SEARCH_FILES: &str = "search.files";
/// Finds the working directory for a run target.
pub const FS_PROJECT_DIR: &str = "fs.project_dir";
/// Reads the run templates for a language.
pub const EDITOR_SETTINGS: &str = "editor.settings";

/// Identifies an editor mutation within a connection.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct EditKey {
    /// Client-generated identifier for this operation.
    pub request_id: String,
}

/// Identifies a connection that can hold an editing lease.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Holder {
    /// Decimal connection identifier.
    pub conn: String,
    /// Device identifier, or `"local"` for a local connection.
    pub device: String,
}

/// Arguments for reading a file.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsReadParams {
    /// Absolute path on the daemon's machine.
    pub path: String,
}

/// File contents and metadata.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsReadResult {
    /// File contents when the file is text.
    pub text: Option<String>,
    /// Whether the file is binary.
    pub binary: bool,
    /// Lowercase SHA-256 hash of the file bytes.
    pub hash: String,
    /// Whether the file is read-only in the editor.
    pub read_only: bool,
}

/// Arguments for writing a file.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsWriteParams {
    /// Request identifier scoped to the connection.
    pub key: EditKey,
    /// Absolute path on the daemon's machine.
    pub path: String,
    /// Text to write to disk.
    pub text: String,
    /// Expected disk hash for the write.
    pub base_hash: Option<String>,
}

/// Disk hash returned after a successful save or write.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HashResult {
    /// Lowercase SHA-256 hash of the file bytes.
    pub hash: String,
}

/// Arguments for opening or closing a document.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocPathParams {
    /// Absolute path on the daemon's machine.
    pub path: String,
}

/// Arguments for taking a lease or reverting a document.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocKeyParams {
    /// Request identifier scoped to the connection.
    pub key: EditKey,
    /// Absolute path on the daemon's machine.
    pub path: String,
}

/// Arguments for saving a document.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocSaveParams {
    /// Request identifier scoped to the connection.
    pub key: EditKey,
    /// Absolute path on the daemon's machine.
    pub path: String,
    /// Expected disk hash, or absent to use the buffer's last known disk hash.
    pub base_hash: Option<String>,
    /// Only create a missing file, regardless of the buffer or supplied base hash.
    #[serde(default)]
    pub expect_missing: bool,
}

/// Arguments for changing a leased document.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocChangeParams {
    /// Request identifier scoped to the connection.
    pub key: EditKey,
    /// Absolute path on the daemon's machine.
    pub path: String,
    /// Document version before these changes.
    pub version: i64,
    /// Changes applied in order.
    pub changes: Vec<Change>,
}

/// Current document on open or resynchronization.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocOpenResult {
    /// Canonical daemon path in the same spelling used by document events.
    #[serde(default)]
    pub path: String,
    /// Document version.
    pub version: i64,
    /// Current document text.
    pub text: String,
    /// Last known disk hash, if available.
    pub disk_hash: Option<String>,
    /// Whether the observed disk contents differ from the buffer's save base.
    #[serde(default)]
    pub disk_changed: bool,
    /// Why the disk file cannot be loaded into an existing buffer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disk_status: Option<DocDiskStatus>,
    /// Whether the buffer has unsaved changes.
    pub dirty: bool,
    /// Current editing lease holder, if any.
    pub lease: Option<Holder>,
    /// Identity of the calling connection.
    pub you: Holder,
    /// Whether the file is read-only in the editor.
    pub read_only: bool,
}

/// Why the file on disk cannot be loaded as editor text.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DocDiskStatus {
    /// The file contains a NUL byte or invalid UTF-8.
    Binary,
    /// The file exceeds the bounded read limit.
    TooLarge {
        /// Observed size in bytes.
        size_bytes: u64,
        /// Maximum file size accepted by a full read.
        limit_bytes: u64,
    },
}

/// A saved editor draft, discovered without reopening its original path.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocRecoveryEntry {
    /// Opaque identifier for reading this draft.
    pub id: String,
    /// Original path of the editor document.
    pub path: String,
    /// Unix timestamp of the last checkpoint, in milliseconds.
    pub saved_at_ms: i64,
}

/// The local session's saved editor drafts.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocRecoveryListResult {
    /// Entries in descending checkpoint order.
    pub drafts: Vec<DocRecoveryEntry>,
}

/// Identifies a saved editor draft.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocRecoveryReadParams {
    /// Identifier returned by the local session's draft list.
    pub id: String,
}

/// Contents of a saved editor draft.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocRecoveryReadResult {
    /// UTF-8 text in standard Base64 to bound the response even for escaped control characters.
    pub text_base64: String,
}

/// Document state returned when the caller takes the editing lease.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocLeaseResult {
    /// Document version.
    pub version: i64,
    /// Current document text.
    pub text: String,
    /// Identity of the calling connection.
    pub you: Holder,
}

/// Document version returned after a change.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocVersionResult {
    /// Document version.
    pub version: i64,
}

/// Document version and text returned after a revert.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DocTextResult {
    /// Document version.
    pub version: i64,
    /// Current document text.
    pub text: String,
}

/// Expected version or disk hash for a text edit.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Base {
    /// Version of an open document.
    Version(i64),
    /// Disk hash of a file.
    Hash(String),
}

/// One file or text operation in an edit batch.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum EditStep {
    /// Applies changes to a document buffer or file.
    Text {
        /// Absolute path to the document or file.
        path: String,
        /// Expected version or hash.
        base: Base,
        /// Changes applied in order.
        changes: Vec<Change>,
    },
    /// Creates a file.
    Create {
        /// Absolute path of the file to create.
        path: String,
        /// Whether to overwrite an existing file.
        #[serde(default)]
        overwrite: bool,
        /// Whether to skip this step if the file exists.
        #[serde(default)]
        ignore_if_exists: bool,
    },
    /// Renames a file, moving its open document state with it.
    Rename {
        /// Absolute source path.
        from: String,
        /// Absolute destination path.
        to: String,
        /// Whether to overwrite an existing destination.
        #[serde(default)]
        overwrite: bool,
        /// Whether to skip this step if the destination exists.
        #[serde(default)]
        ignore_if_exists: bool,
    },
    /// Deletes a file or directory.
    Delete {
        /// Absolute path to delete.
        path: String,
        /// Whether to delete a directory's contents recursively.
        #[serde(default)]
        recursive: bool,
        /// Whether to skip this step if the path does not exist.
        #[serde(default)]
        ignore_if_not_exists: bool,
    },
}

/// Arguments for applying an ordered batch of edits.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct EditApplyParams {
    /// Request identifier scoped to the connection.
    pub key: EditKey,
    /// File and text edits to apply in order.
    pub steps: Vec<EditStep>,
}

/// A file that prevented an edit batch from being applied.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct EditConflict {
    /// Absolute path on the daemon's machine.
    pub path: String,
    /// Reason the step conflicted.
    pub reason: String,
}

/// Outcome of an ordered batch of edits.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct EditApplyResult {
    /// Whether the entire batch was applied.
    pub applied: bool,
    /// Conflicts that prevented the batch from being applied.
    pub conflicts: Vec<EditConflict>,
}

/// Arguments for starting a streaming text search.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SearchTextParams {
    /// Request identifier scoped to the connection.
    pub key: EditKey,
    /// Absolute search root on the daemon's machine.
    pub root: String,
    /// Literal text or regular expression to search for.
    pub query: String,
    /// Whether to interpret the query as a regular expression.
    pub regex: bool,
    /// Whether the search is case-sensitive.
    pub case: bool,
    /// Whether to require whole-word matches.
    pub word: bool,
    /// Globs of paths to include.
    pub include: Vec<String>,
    /// Globs of paths to exclude.
    pub exclude: Vec<String>,
    /// Optional execution budget in milliseconds, capped at the server default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_ms: Option<u64>,
}

/// Acknowledgment that a text search started.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SearchStarted {
    /// Identifier of the text search.
    pub id: u64,
}

/// Arguments for canceling a text search.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SearchCancelParams {
    /// Identifier of the text search.
    pub id: u64,
}

/// Arguments for listing searchable files.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SearchFilesParams {
    /// Absolute search root on the daemon's machine.
    pub root: String,
    /// Opts into ranked quick open. An empty query checks recent paths only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub query: Option<String>,
    /// Requested number of ranked paths.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<usize>,
    /// Absolute paths to check within the root, in client order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recent_paths: Vec<String>,
}

/// Searchable files under a root.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SearchFilesResult {
    /// File paths relative to the requested root.
    pub paths: Vec<String>,
    /// Whether additional paths were omitted.
    pub truncated: bool,
    /// Outcome when the request opted into ranked search.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<FileSearchStatus>,
    /// Recent files checked for existence in the requested root.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recent: Vec<RecentFile>,
}

/// Successful outcome of a ranked file search. RPC errors are returned separately.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FileSearchStatus {
    /// At least one path matched and all matches fit.
    Completed,
    /// No paths matched.
    Empty,
    /// Additional matching paths were omitted.
    Truncated,
}

/// Existence of a client-supplied recent file.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RecentFile {
    /// Original absolute path supplied by the client.
    pub path: String,
    /// The path resolves to an existing regular file inside the root.
    pub exists: bool,
}

/// How a text search ended.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SearchEndStatus {
    /// The traversal completed.
    Completed,
    /// The execution budget expired.
    TimedOut,
    /// At least one extra match exceeded the result cap.
    ResultCap,
    /// The caller cancelled the search.
    Cancelled,
    /// Search setup or traversal failed.
    Failed,
}

/// Files the text search skipped.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct SearchSkipped {
    /// Files that exceeded the per-file read limit.
    pub too_large: u64,
    /// Files containing a NUL byte or invalid UTF-8.
    pub binary: u64,
    /// Files or directory entries that could not be read.
    pub unreadable: u64,
    /// Ignored regular files in directories whose traversal finished.
    pub ignored: u64,
    /// Pruned directories, counted once per subtree without opening them.
    #[serde(default)]
    pub ignored_directories: u64,
}

/// Terminal information on the last batch of a text search.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SearchEnd {
    /// Why the search ended.
    pub status: SearchEndStatus,
    /// The first traversal or setup error, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// Skip counts accumulated before the search ended.
    pub skipped: SearchSkipped,
}

/// A text search match on one document line.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SearchHit {
    /// Absolute path on the daemon's machine.
    pub path: String,
    /// Zero-based document line.
    pub line: u32,
    /// Start column in UTF-16 code units.
    pub character: u32,
    /// Exclusive end column in UTF-16 code units, capped at the end of the line.
    pub end_character: u32,
    /// Text preview of the match.
    pub preview: String,
}

/// Arguments for finding a run target's working directory.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsProjectDirParams {
    /// Absolute path on the daemon's machine.
    pub path: String,
}

/// Working directory for a run target.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsProjectDirResult {
    /// Absolute ancestor directory of the requested path.
    pub dir: String,
}

/// Command overrides for a language's run targets.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RunTemplate {
    /// Editor language identifier.
    pub lang: String,
    /// Override for running a test target.
    #[serde(default)]
    pub test: Option<String>,
    /// Override for running a main target.
    #[serde(default)]
    pub main: Option<String>,
}

/// Arguments for reading run templates.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct EditorSettingsParams {
    /// Editor language identifier.
    pub lang: String,
}

/// Run templates configured for the requested language.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct EditorSettingsResult {
    /// Configured overrides, or an empty list if there are none.
    pub run_templates: Vec<RunTemplate>,
}

/// Reason a document event was sent.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DocEventKind {
    /// The document was edited.
    Changed,
    /// The editing lease changed.
    Lease,
    /// The file on disk changed or was deleted.
    Disk,
    /// The document was saved.
    Saved,
    /// The document moved to another path.
    Renamed,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{
        Base, DOC_CHANGE, DOC_CLOSE, DOC_LEASE, DOC_OPEN, DOC_REVERT, DOC_SAVE, DocEventKind,
        EDIT_APPLY, EDITOR_SETTINGS, EditStep, EditorSettingsResult, FS_PROJECT_DIR, FS_READ,
        FS_WRITE, RunTemplate, SEARCH_CANCEL, SEARCH_FILES, SEARCH_TEXT, SearchHit,
    };
    use crate::api::{self, Event};
    use crate::git::{GIT_BLAME, GIT_LOG_FILE, GIT_REVERT_HUNK, GIT_SHOW, GIT_STAGE_HUNK};
    use crate::text::Change;

    #[test]
    fn base_is_externally_tagged() {
        assert_eq!(
            serde_json::to_value(Base::Version(3)).unwrap(),
            json!({"version": 3})
        );
        assert_eq!(
            serde_json::to_value(Base::Hash("ab".into())).unwrap(),
            json!({"hash": "ab"})
        );
    }

    #[test]
    fn edit_steps_are_tagged_by_kind_and_flags_default_false() {
        let step: EditStep =
            serde_json::from_value(json!({"kind": "rename", "from": "/r/a", "to": "/r/b"}))
                .unwrap();
        assert_eq!(
            step,
            EditStep::Rename {
                from: "/r/a".into(),
                to: "/r/b".into(),
                overwrite: false,
                ignore_if_exists: false
            }
        );
        let text = EditStep::Text {
            path: "/r/a".into(),
            base: Base::Version(2),
            changes: vec![],
        };
        assert_eq!(
            serde_json::to_value(&text).unwrap(),
            json!({"kind": "text", "path": "/r/a", "base": {"version": 2}, "changes": []})
        );
    }

    #[test]
    fn whole_document_change_omits_range() {
        let change: Change =
            serde_json::from_value(json!({"range": null, "rangeLength": 42, "text": "x"})).unwrap();
        assert!(change.range.is_none());
        assert_eq!(serde_json::to_value(&change).unwrap(), json!({"text": "x"}));
    }

    #[test]
    fn editor_events_use_explicit_tags() {
        let hits = Event::SearchHits {
            id: 1,
            hits: vec![],
            done: true,
            truncated: false,
            incomplete: false,
            end: None,
        };
        assert_eq!(serde_json::to_value(&hits).unwrap()["type"], "search_hits");
        let doc = Event::Doc {
            path: "/r/a".into(),
            kind: DocEventKind::Renamed,
            version: 2,
            dirty: None,
            changes: None,
            holder: None,
            disk_hash: None,
            disk_status: None,
            new_path: Some("/r/b".into()),
        };
        let value = serde_json::to_value(&doc).unwrap();
        assert_eq!(
            (
                value["type"].as_str(),
                value["kind"].as_str(),
                value["new_path"].as_str()
            ),
            (Some("doc"), Some("renamed"), Some("/r/b"))
        );
    }

    #[test]
    fn search_hit_carries_end_character() {
        let hit = SearchHit {
            path: "/r/a".into(),
            line: 0,
            character: 2,
            end_character: 5,
            preview: "x".into(),
        };
        assert_eq!(serde_json::to_value(&hit).unwrap()["end_character"], 5);
    }

    #[test]
    fn every_editor_method_is_advertised() {
        for method in [
            FS_READ,
            FS_WRITE,
            DOC_OPEN,
            DOC_CLOSE,
            DOC_CHANGE,
            DOC_LEASE,
            DOC_SAVE,
            DOC_REVERT,
            EDIT_APPLY,
            SEARCH_TEXT,
            SEARCH_CANCEL,
            SEARCH_FILES,
            FS_PROJECT_DIR,
            EDITOR_SETTINGS,
            GIT_BLAME,
            GIT_LOG_FILE,
            GIT_SHOW,
            GIT_STAGE_HUNK,
            GIT_REVERT_HUNK,
        ] {
            assert!(api::METHODS.contains(&method), "{method}");
        }
    }

    #[test]
    fn run_template_fields_default_to_none() {
        let template: RunTemplate =
            serde_json::from_value(json!({"lang": "rust", "test": "cargo test {name}"})).unwrap();
        assert_eq!(
            template,
            RunTemplate {
                lang: "rust".into(),
                test: Some("cargo test {name}".into()),
                main: None
            }
        );
        let result = EditorSettingsResult {
            run_templates: vec![template],
        };
        assert_eq!(
            serde_json::to_value(&result).unwrap()["run_templates"][0]["lang"],
            "rust"
        );
    }
}
