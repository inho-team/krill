use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use krill_core::lsp::client::{self, SyncKind};
use krill_protocol::{lsp::language_id, text::Change, uri::file_uri};
use serde_json::Value;

use super::notification;

type Current = Box<dyn FnOnce() -> Option<(i64, String)> + Send>;

pub(crate) struct Snapshot {
    pub(crate) path: PathBuf,
    pub(crate) version: i64,
    pub(crate) text: String,
}

impl Snapshot {
    pub(super) fn into_job(self) -> DocumentJob {
        let language = language_id(&self.path.to_string_lossy())
            .unwrap_or_default()
            .into();
        DocumentJob::Open {
            path: self.path,
            language,
            version: self.version,
            text: self.text,
        }
    }
}

pub(super) enum DocumentJob {
    Open {
        path: PathBuf,
        language: String,
        version: i64,
        text: String,
    },
    OpenCurrent(PathBuf, Current),
    Change {
        path: PathBuf,
        version: i64,
        changes: Vec<Change>,
        current: Current,
    },
    Close(PathBuf),
    Save(PathBuf),
}

pub(super) struct Documents {
    sync: SyncKind,
    versions: BTreeMap<PathBuf, i64>,
}

impl Documents {
    pub(super) fn new(sync: SyncKind) -> Self {
        Self {
            sync,
            versions: BTreeMap::new(),
        }
    }

    pub(super) fn message(&mut self, job: DocumentJob) -> Option<Value> {
        match job {
            DocumentJob::Open {
                path,
                language,
                version,
                text,
            } => self.open(path, &language, version, &text),
            DocumentJob::OpenCurrent(path, current) => {
                let (version, text) = current()?;
                let language = language_id(&path.to_string_lossy())?;
                self.open(path, language, version, &text)
            }
            DocumentJob::Change {
                path,
                version,
                changes,
                current,
            } => self.change(&path, version, &changes, current),
            DocumentJob::Close(path) => {
                let _version = self.versions.remove(&path)?;
                Some(notification(
                    "textDocument/didClose",
                    client::did_close(&file_uri(&path.to_string_lossy())),
                ))
            }
            DocumentJob::Save(path) => {
                let _version = self.versions.get(&path)?;
                Some(notification(
                    "textDocument/didSave",
                    client::did_save(&file_uri(&path.to_string_lossy())),
                ))
            }
        }
    }

    fn open(&mut self, path: PathBuf, language: &str, version: i64, text: &str) -> Option<Value> {
        if self.versions.contains_key(&path) {
            return None;
        }
        let uri = file_uri(&path.to_string_lossy());
        let _old = self.versions.insert(path, version);
        Some(notification(
            "textDocument/didOpen",
            client::did_open(&uri, language, version, text),
        ))
    }

    fn change(
        &mut self,
        path: &Path,
        version: i64,
        changes: &[Change],
        current: Current,
    ) -> Option<Value> {
        let sent = self.versions.get_mut(path)?;
        if version <= *sent {
            return None;
        }
        let uri = file_uri(&path.to_string_lossy());
        let params = match self.sync {
            SyncKind::None => return None,
            SyncKind::Incremental => {
                *sent = version;
                client::did_change(&uri, version, changes)
            }
            SyncKind::Full => {
                let (version, text) = current()?;
                if version <= *sent {
                    return None;
                }
                *sent = version;
                client::did_change_full(&uri, version, &text)
            }
        };
        Some(notification("textDocument/didChange", params))
    }

    pub(super) fn close_all(&mut self) -> impl Iterator<Item = Value> + use<> {
        std::mem::take(&mut self.versions).into_keys().map(|path| {
            notification(
                "textDocument/didClose",
                client::did_close(&file_uri(&path.to_string_lossy())),
            )
        })
    }
}
