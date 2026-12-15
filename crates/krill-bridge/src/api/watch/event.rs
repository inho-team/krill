//! Typed daemon events that shared and mobile screens read.

use krill_protocol::editor::{DocEventKind, Holder};
use krill_protocol::text::Change;
use serde::Deserialize;
use serde_json::Value;

use crate::api::doc::{HolderView, TextChangeView};

/// Why a document event was sent.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DocEventKindView {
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

/// A daemon event the app reads, decoded as leniently as the Dart readers
/// it replaces.
#[derive(Clone, Debug, PartialEq)]
pub enum WatchEvent {
    /// An open document's text, lease, disk state or path changed.
    Doc {
        /// Absolute document path before this event.
        path: String,
        /// Reason for the event.
        kind: DocEventKindView,
        /// Current document version.
        version: i64,
        /// Whether the daemon buffer has unsaved edits, when reported.
        dirty: Option<bool>,
        /// Sequential changes, if included.
        changes: Option<Vec<TextChangeView>>,
        /// Current editing lease holder, if any.
        holder: Option<HolderView>,
        /// Known disk hash, or none on deletion.
        disk_hash: Option<String>,
        /// New absolute path on a rename.
        new_path: Option<String>,
    },
    /// A worktree's git state changed.
    GitChanged {
        /// Worktree root.
        root: String,
    },
    /// A git job finished.
    GitJob {
        /// Worktree root.
        root: String,
        /// Job number, or none when the daemon omitted it.
        job: Option<i64>,
    },
    /// An Inbox item changed.
    Inbox {
        /// Item that changed, if reported.
        id: Option<i64>,
    },
    /// A wiki batch changed.
    Wiki {
        /// Batch the event concerns, if any.
        batch: Option<i64>,
    },
    /// Synchronization moved one or more local wiki refs.
    WikiSynced,
    /// The host roster or a host's synchronization status changed.
    HostsChanged,
    /// A language server notification or request.
    Lsp {
        /// Original LSP method.
        method: String,
        /// Reply token as JSON text (a string or a number), or none when
        /// absent or `null`; notifications have none.
        token: Option<String>,
        /// Original LSP parameters as JSON text (`null` when absent).
        params_json: String,
    },
}

/// Mirrors the Dart readers field by field: a field they defaulted or read
/// as null is optional here, a field they cast non-null is required.
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum WireEvent {
    Doc {
        path: String,
        kind: DocEventKind,
        version: i64,
        #[serde(default)]
        dirty: Option<bool>,
        #[serde(default)]
        changes: Option<Vec<Change>>,
        #[serde(default)]
        holder: Option<Holder>,
        #[serde(default)]
        disk_hash: Option<String>,
        #[serde(default)]
        new_path: Option<String>,
    },
    GitChanged {
        root: String,
    },
    GitJob {
        root: String,
        #[serde(default)]
        job: Value,
    },
    Inbox {
        #[serde(default)]
        id: Value,
    },
    Wiki {
        #[serde(default)]
        batch: Value,
    },
    #[serde(rename = "wiki.synced")]
    WikiSynced,
    #[serde(rename = "hosts.changed")]
    HostsChanged,
    Lsp {
        method: String,
        #[serde(default)]
        token: Value,
        #[serde(default)]
        params: Value,
    },
    #[serde(other)]
    Other,
}

/// Decodes an event line, or returns none for kinds the app does not read
/// and for lines its Dart readers would have rejected.
pub(crate) fn watch_event(line: &str) -> Option<WatchEvent> {
    let wire: WireEvent = serde_json::from_str(line).ok()?;
    Some(match wire {
        WireEvent::Doc {
            path,
            kind,
            version,
            dirty,
            changes,
            holder,
            disk_hash,
            new_path,
        } => WatchEvent::Doc {
            path,
            kind: kind.into(),
            version,
            dirty,
            changes: changes.map(|changes| changes.into_iter().map(Into::into).collect()),
            holder: holder.map(HolderView::from),
            disk_hash,
            new_path,
        },
        WireEvent::GitChanged { root } => WatchEvent::GitChanged { root },
        WireEvent::GitJob { root, job } => WatchEvent::GitJob {
            root,
            job: job.as_i64(),
        },
        // Dart compared these ids with `==`, so a non-integer matched nothing
        // but still reached the screen (a starting job checks on any event).
        WireEvent::Inbox { id } => WatchEvent::Inbox { id: id.as_i64() },
        WireEvent::Wiki { batch } => WatchEvent::Wiki {
            batch: batch.as_i64(),
        },
        WireEvent::WikiSynced => WatchEvent::WikiSynced,
        WireEvent::HostsChanged => WatchEvent::HostsChanged,
        WireEvent::Lsp {
            method,
            token,
            params,
        } => WatchEvent::Lsp {
            method,
            token: (!token.is_null()).then(|| token.to_string()),
            params_json: params.to_string(),
        },
        WireEvent::Other => return None,
    })
}

impl From<DocEventKind> for DocEventKindView {
    fn from(kind: DocEventKind) -> Self {
        match kind {
            DocEventKind::Changed => Self::Changed,
            DocEventKind::Lease => Self::Lease,
            DocEventKind::Disk => Self::Disk,
            DocEventKind::Saved => Self::Saved,
            DocEventKind::Renamed => Self::Renamed,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{DocEventKindView, WatchEvent, watch_event};
    use crate::api::doc::{HolderView, TextChangeView, TextPosView, TextRangeView};

    #[test]
    fn watch_event_parses_known_kinds() {
        assert_eq!(
            watch_event(
                r#"{"type":"doc","path":"/a","kind":"changed","version":3,"dirty":true,
                "changes":[{"range":{"start":{"line":0,"character":1},
                "end":{"line":0,"character":2}},"text":"x"},{"text":"all"}],
                "holder":{"conn":"7","device":"local"},"disk_hash":null,"extra":1}"#
            ),
            Some(WatchEvent::Doc {
                path: "/a".into(),
                kind: DocEventKindView::Changed,
                version: 3,
                dirty: Some(true),
                changes: Some(vec![
                    TextChangeView {
                        range: Some(TextRangeView {
                            start: TextPosView {
                                line: 0,
                                character: 1
                            },
                            end: TextPosView {
                                line: 0,
                                character: 2
                            },
                        }),
                        text: "x".into(),
                    },
                    TextChangeView {
                        range: None,
                        text: "all".into()
                    },
                ]),
                holder: Some(HolderView {
                    conn: "7".into(),
                    device: "local".into()
                }),
                disk_hash: None,
                new_path: None,
            })
        );
        assert_eq!(
            watch_event(r#"{"type":"git_changed","root":"/r"}"#),
            Some(WatchEvent::GitChanged { root: "/r".into() })
        );
        assert_eq!(
            watch_event(r#"{"type":"git_job","root":"/r","job":4}"#),
            Some(WatchEvent::GitJob {
                root: "/r".into(),
                job: Some(4)
            })
        );
        assert_eq!(
            watch_event(r#"{"type":"inbox","id":9}"#),
            Some(WatchEvent::Inbox { id: Some(9) })
        );
        assert_eq!(
            watch_event(r#"{"type":"wiki","kind":"applied","batch":2}"#),
            Some(WatchEvent::Wiki { batch: Some(2) })
        );
        assert_eq!(
            watch_event(
                r#"{"type":"lsp","lang":"rust","root":"/r","method":"textDocument/publishDiagnostics","params":{"uri":"file:///a","diagnostics":[]}}"#
            ),
            Some(WatchEvent::Lsp {
                method: "textDocument/publishDiagnostics".into(),
                token: None,
                params_json: r#"{"diagnostics":[],"uri":"file:///a"}"#.into(),
            })
        );
        assert_eq!(
            watch_event(r#"{"type":"search_hits","id":1,"hits":[],"done":true,"truncated":false}"#),
            None
        );
    }

    #[test]
    fn watch_event_parses_shared_wiki_kinds() {
        assert_eq!(
            watch_event(r#"{"type":"wiki.synced","refs":["refs/heads/main"]}"#),
            Some(WatchEvent::WikiSynced)
        );
        assert_eq!(
            watch_event(r#"{"type":"wiki.synced"}"#),
            Some(WatchEvent::WikiSynced)
        );
        assert_eq!(
            watch_event(r#"{"type":"hosts.changed"}"#),
            Some(WatchEvent::HostsChanged)
        );
        assert_eq!(
            watch_event(r#"{"type":"hosts.changed","future":1}"#),
            Some(WatchEvent::HostsChanged)
        );
    }

    #[test]
    fn watch_event_defaults_what_dart_read_as_null() {
        assert_eq!(
            watch_event(r#"{"type":"inbox"}"#),
            Some(WatchEvent::Inbox { id: None })
        );
        // Dart compared the id with `==`, so a non-integer id matched nothing
        // while list-wide listeners still refreshed.
        assert_eq!(
            watch_event(r#"{"type":"inbox","id":"x"}"#),
            Some(WatchEvent::Inbox { id: None })
        );
        assert_eq!(
            watch_event(r#"{"type":"wiki","batch":18446744073709551615}"#),
            Some(WatchEvent::Wiki { batch: None })
        );
        assert_eq!(
            watch_event(r#"{"type":"wiki","kind":"batch_ready"}"#),
            Some(WatchEvent::Wiki { batch: None })
        );
        assert_eq!(
            watch_event(r#"{"type":"git_job","root":"/r"}"#),
            Some(WatchEvent::GitJob {
                root: "/r".into(),
                job: None
            })
        );
        assert_eq!(
            watch_event(r#"{"type":"lsp","method":"m","token":7}"#),
            Some(WatchEvent::Lsp {
                method: "m".into(),
                token: Some("7".into()),
                params_json: "null".into(),
            })
        );
        assert_eq!(
            watch_event(r#"{"type":"lsp","method":"m","token":"t","params":{}}"#),
            Some(WatchEvent::Lsp {
                method: "m".into(),
                token: Some("\"t\"".into()),
                params_json: "{}".into(),
            })
        );
        assert_eq!(
            watch_event(r#"{"type":"lsp","method":"m","token":null}"#),
            Some(WatchEvent::Lsp {
                method: "m".into(),
                token: None,
                params_json: "null".into(),
            })
        );
        let doc = watch_event(r#"{"type":"doc","path":"/a","kind":"lease","version":1}"#);
        assert!(matches!(
            doc,
            Some(WatchEvent::Doc {
                kind: DocEventKindView::Lease,
                dirty: None,
                changes: None,
                holder: None,
                ..
            })
        ));
    }

    #[test]
    fn git_job_with_an_unreadable_job_still_arrives() {
        for line in [
            r#"{"type":"git_job","root":"/r","job":"4"}"#,
            r#"{"type":"git_job","root":"/r","job":18446744073709551615}"#,
        ] {
            assert_eq!(
                watch_event(line),
                Some(WatchEvent::GitJob {
                    root: "/r".into(),
                    job: None
                }),
                "{line}"
            );
        }
    }

    #[test]
    fn watch_event_rejects_what_dart_cast_non_null() {
        for line in [
            r#"{"type":"doc","kind":"lease","version":1}"#,
            r#"{"type":"doc","path":"/a","kind":"moved","version":1}"#,
            r#"{"type":"doc","path":"/a","kind":"lease"}"#,
            r#"{"type":"doc","path":"/a","kind":"changed","version":1,"changes":[{"range":null}]}"#,
            r#"{"type":"doc","path":"/a","kind":"lease","version":1,"holder":{"conn":"1"}}"#,
            r#"{"type":"git_changed"}"#,
            r#"{"type":"git_job","job":1}"#,
            r#"{"type":"lsp","params":{}}"#,
            r#"{"no_type":true}"#,
            "{invalid JSON",
        ] {
            assert_eq!(watch_event(line), None, "{line}");
        }
    }
}
