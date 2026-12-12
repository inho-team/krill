//! Runtime state shared by the editor RPC methods.

use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError, Weak};

use krill_ide::editor::READ_MAX_BYTES;
use krill_ide::editor::file::FileError;
use krill_protocol::editor::Holder;
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde_json::json;

use crate::paths::SessionPaths;
use crate::server::ConnectionOrigin;

pub(crate) mod apply;
pub(crate) mod docs;
mod outbox;
mod receipts;
mod recovery;
pub(crate) mod scope;
pub(crate) mod search;
pub(crate) mod watch;
pub(crate) mod workspace;

use docs::DocStore;
pub(crate) use outbox::{Outbox, OutboxSub};
use receipts::Receipts;
use recovery::Recovery;
pub(crate) use recovery::{RecoveryWake, RecoveryWork};
use search::Searches;
use watch::{Batch, FileWatcher};

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub(crate) struct ConnId(pub(crate) u64);

pub(crate) struct Peer {
    pub(crate) conn: ConnId,
    pub(crate) origin: ConnectionOrigin,
}

impl Peer {
    pub(crate) fn holder(&self) -> Holder {
        let device = match &self.origin {
            ConnectionOrigin::Local => "local".into(),
            #[cfg(unix)]
            ConnectionOrigin::Remote(device) => device.id.to_string(),
        };
        Holder {
            conn: self.conn.0.to_string(),
            device,
        }
    }
}

pub(crate) struct Actor {
    pub(crate) conn: ConnId,
    pub(crate) holder: Holder,
}

impl From<&Peer> for Actor {
    fn from(peer: &Peer) -> Self {
        Self {
            conn: peer.conn,
            holder: peer.holder(),
        }
    }
}

pub(crate) struct Editor {
    pub(crate) outbox: Arc<Outbox>,
    pub(crate) docs: Arc<DocStore>,
    pub(crate) receipts: Receipts,
    pub(crate) home: PathBuf,
    pub(crate) searches: Searches,
    pub(crate) watcher: Arc<FileWatcher>,
    pub(crate) workspace: Arc<workspace::Workspace>,
    disk_writes: Mutex<()>,
}

impl Editor {
    pub(crate) fn new(paths: &SessionPaths) -> Self {
        let outbox = Arc::new(Outbox::default());
        let recovery = Recovery::new(paths.editor_recovery());
        let target = Arc::new(OnceLock::<Weak<DocStore>>::new());
        let callback_target = Arc::clone(&target);
        let workspace = Arc::new(workspace::Workspace::new(Arc::clone(&outbox)));
        let watch_workspace = Arc::downgrade(&workspace);
        let watcher = FileWatcher::new(Box::new(move |batch| {
            if let Some(workspace) = watch_workspace.upgrade() {
                workspace.changed(&batch);
            }
            if let Some(docs) = callback_target.get().and_then(Weak::upgrade) {
                observe_documents(&docs, &batch);
            }
        }));
        let docs = DocStore::new(recovery, Arc::clone(&outbox), watcher.clone());
        let _target = target.set(Arc::downgrade(&docs));
        Self {
            outbox,
            docs,
            receipts: Receipts::default(),
            home: crate::bots::jobs::krill_home(&paths.root),
            searches: Searches::default(),
            watcher,
            workspace,
            disk_writes: Mutex::default(),
        }
    }

    pub(crate) fn lock_disk(&self) -> MutexGuard<'_, ()> {
        self.disk_writes
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn disconnected(&self, conn: ConnId) {
        self.workspace.disconnect(&self.watcher, conn);
        self.searches.cancel_conn(conn);
        self.receipts.forget(conn);
        self.docs.disconnect(conn);
    }

    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "Editor lifecycle checks use the idle diagnostic")
    )]
    pub(crate) fn idle(&self) -> bool {
        self.docs.open_count() == 0 && !self.watcher.is_running() && self.searches.is_empty()
    }
}

fn observe_documents(docs: &DocStore, batch: &Batch) {
    if batch.lost {
        for path in docs.open_paths() {
            docs.disk_changed(&path);
        }
        return;
    }
    for key in batch.changed.iter().filter(|key| key.is_document()) {
        docs.disk_changed(&key.path);
    }
}

#[derive(Debug)]
pub(crate) enum EditorError {
    Code { code: &'static str, detail: String },
    Conflict { disk_hash: Option<String> },
    ReadLimit { size_bytes: u64 },
    NotFound,
    TooMany,
    Invalid(String),
    Io(io::Error),
}

impl EditorError {
    pub(crate) fn code(code: &'static str, detail: impl Into<String>) -> Self {
        Self::Code {
            code,
            detail: detail.into(),
        }
    }
}

impl From<io::Error> for EditorError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<FileError> for EditorError {
    fn from(error: FileError) -> Self {
        match error {
            FileError::NotFound => Self::NotFound,
            FileError::NotAFile => Self::Invalid("path is not a regular file".into()),
            FileError::TooLarge { size_bytes } => Self::ReadLimit { size_bytes },
            FileError::Io(error) => Self::Io(error),
        }
    }
}

impl From<EditorError> for RpcError {
    fn from(error: EditorError) -> Self {
        let (code, message, data) = match error {
            EditorError::Code { code, detail } => (-32003, code, json!({"detail": detail})),
            EditorError::Conflict { disk_hash } => (
                -32003,
                errors::FS_CONFLICT,
                json!({"detail": "disk hash differs from the expected hash", "disk_hash": disk_hash}),
            ),
            EditorError::ReadLimit { size_bytes } => (
                -32003,
                errors::FS_TOO_LARGE,
                json!({"detail": "file exceeds the read limit", "size_bytes": size_bytes, "limit_bytes": READ_MAX_BYTES}),
            ),
            EditorError::NotFound => (
                -32003,
                errors::NOT_FOUND,
                json!({"detail": "path not found"}),
            ),
            EditorError::TooMany => (
                -32005,
                "too_many",
                json!({"detail": "open document limit reached"}),
            ),
            EditorError::Invalid(detail) => {
                (-32602, errors::INVALID_PARAMS, json!({"detail": detail}))
            }
            EditorError::Io(error) => (
                -32003,
                errors::COMMAND_FAILED,
                json!({"detail":error.to_string()}),
            ),
        };
        Self {
            code,
            message: message.into(),
            data: Some(data),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    use super::Editor;
    use super::docs::tests::{Fixture, actor};
    use crate::paths::SessionPaths;

    #[test]
    fn closing_editor_releases_watch_and_buffers() {
        let fixture = Fixture::new();
        let editor = Editor::new(&SessionPaths::at(fixture.dir.clone(), "test"));
        for id in [1, 2] {
            let _opened = editor.docs.open(&actor(id), &fixture.path).unwrap();
        }
        assert!(!editor.idle());
        for id in [1, 2] {
            editor.docs.close(actor(id).conn, &fixture.path).unwrap();
        }
        let deadline = Instant::now() + Duration::from_secs(1);
        while !editor.idle() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(editor.idle());
    }

    #[test]
    fn disconnect_cancels_searches() {
        use krill_ide::search::TextQuery;
        use std::fs;
        use std::sync::Arc;

        let fixture = Fixture::new();
        let editor = Editor::new(&SessionPaths::at(fixture.dir.clone(), "test"));
        for index in 0..128 {
            fs::File::create(fixture.dir.join(index.to_string()))
                .unwrap()
                .set_len(1 << 20)
                .unwrap();
        }
        let conn = actor(1).conn;
        let query = TextQuery {
            root: fixture.dir.clone(),
            query: "absent".into(),
            regex: false,
            case: true,
            word: false,
            include: Vec::new(),
            exclude: Vec::new(),
        };
        let _id = editor
            .searches
            .start(
                conn,
                query,
                krill_ide::search::TEXT_BUDGET,
                Arc::clone(&editor.outbox),
            )
            .unwrap();
        assert!(!editor.idle());
        editor.disconnected(conn);
        let deadline = Instant::now() + Duration::from_secs(1);
        while !editor.idle() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(editor.idle());
    }
}

#[cfg(test)]
mod workspace_tests {
    use std::fs;
    use std::time::{Duration, Instant};

    use krill_protocol::fs::FsWatchParams;

    use super::{ConnId, Editor};
    use crate::editor::docs::tests::Fixture;
    use crate::paths::SessionPaths;

    #[test]
    fn disconnect_releases_the_last_workspace_watch() {
        let fixture = Fixture::new();
        let root = fixture.dir.to_string_lossy().into_owned();
        let expanded = fixture.dir.join("expanded");
        fs::create_dir(&expanded).unwrap();
        let editor = Editor::new(&SessionPaths::at(fixture.dir.clone(), "test"));
        assert!(editor.idle());
        let params = FsWatchParams {
            root: Some(root),
            expanded: vec![expanded.to_string_lossy().into_owned()],
        };
        for conn in [ConnId(1), ConnId(2)] {
            let setup = editor
                .workspace
                .files(&editor.watcher, conn, params.clone())
                .unwrap();
            assert_eq!(setup.failed, [] as [String; 0]);
        }
        assert!(!editor.idle());
        editor.disconnected(ConnId(1));
        assert!(!editor.idle());
        editor.disconnected(ConnId(2));
        let deadline = Instant::now() + Duration::from_secs(2);
        while !editor.idle() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(editor.idle());
    }
}
