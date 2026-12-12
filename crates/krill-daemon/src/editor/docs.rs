//! Document buffers, their editing leases, and ordered observer notifications.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use krill_ide::editor::file::{self, FileError, Loaded, StagedWrite};
use krill_ide::editor::{MAX_OPEN_DOCS, READ_MAX_BYTES};
use krill_protocol::api::Event;
use krill_protocol::editor::{
    DocDiskStatus, DocEventKind, DocLeaseResult, DocOpenResult, DocRecoveryEntry, DocTextResult,
    EditApplyResult, Holder,
};
use krill_protocol::text::{self, Change, LineIndex, Range, TextError};
use krill_protocol::{errors, wire};

use crate::runtime::diagnostic;

use super::apply::{self, DocUpdate, Step};
use super::outbox::event_size;
use super::recovery::{Recovered, Recovery, RecoveryWake, timestamp};
use super::{Actor, ConnId, EditorError, Outbox};

pub(crate) const DOC_EVENT_BYTES: usize = wire::MAX_PENDING;

pub(super) fn wire_path(path: &Path) -> String {
    let path = path.to_string_lossy();
    if cfg!(windows) {
        krill_protocol::uri::strip_windows_verbatim_prefix(&path).into_owned()
    } else {
        path.into_owned()
    }
}

/// Receives document changes in lock order.
///
/// Callbacks run under the document lock and must not reenter `DocStore`.
pub(crate) trait DocObserver: Send + Sync {
    fn opened(&self, path: &Path, version: i64, text: &str);
    fn changed(&self, path: &Path, version: i64, changes: &[Change]);
    fn closed(&self, path: &Path);
    fn saved(&self, path: &Path);
    fn renamed(&self, from: &Path, to: &Path);
    fn attached(&self, path: &Path, conn: ConnId);
}

pub(crate) trait Watch: Send + Sync {
    fn watch(&self, path: &Path);
    fn unwatch(&self, path: &Path);
}

pub(crate) struct DocStore {
    state: Mutex<State>,
    outbox: Arc<Outbox>,
    watch: Arc<dyn Watch>,
    recovery: Recovery,
    pub(crate) recovery_wake: RecoveryWake,
}

#[derive(Default)]
struct State {
    docs: BTreeMap<PathBuf, Doc>,
    observers: Vec<Arc<dyn DocObserver>>,
}

pub(super) struct Doc {
    pub(super) text: String,
    pub(super) version: i64,
    disk_hash: Option<String>,
    observed_hash: Option<String>,
    disk_status: Option<DocDiskStatus>,
    recovery_origin: Option<PathBuf>,
    checkpointed: bool,
    pub(super) dirty: bool,
    pub(super) read_only: bool,
    pub(super) lease: Option<(ConnId, Holder)>,
    openers: BTreeSet<ConnId>,
}

impl DocStore {
    pub(crate) fn new(recovery: Recovery, outbox: Arc<Outbox>, watch: Arc<dyn Watch>) -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::default(),
            outbox,
            watch,
            recovery,
            recovery_wake: RecoveryWake::default(),
        })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn apply(
        &self,
        conn: ConnId,
        steps: &[Step],
    ) -> Result<EditApplyResult, EditorError> {
        let mut state = self.lock();
        let applied = apply::execute(conn, steps, &state.docs)?;
        for update in applied.updates {
            self.apply_update(&mut state, update);
        }
        Ok(applied.result)
    }

    fn apply_update(&self, state: &mut State, update: DocUpdate) {
        let State { docs, observers } = state;
        match update {
            DocUpdate::Text {
                path,
                text,
                changes,
            } => {
                let Some(doc) = docs.get_mut(&path) else {
                    return;
                };
                doc.text = text;
                doc.version += 1;
                self.mark_dirty(doc);
                for observer in observers {
                    observer.changed(&path, doc.version, &changes);
                }
                // edit.apply only acknowledges success; the caller needs the changes too.
                self.send(doc, &path, DocEventKind::Changed, Some(&changes), None);
            }
            DocUpdate::Rename { from, to } => self.rename_open(state, &from, &to),
            DocUpdate::Delete(path) => {
                for (path, doc) in docs.iter_mut().filter(|(open, _)| open.starts_with(&path)) {
                    self.mark_disk_removed(path, doc);
                }
            }
        }
    }

    fn rename_open(&self, state: &mut State, from: &Path, to: &Path) {
        let moved: Vec<_> = state
            .docs
            .keys()
            .filter_map(|path| {
                let tail = path.strip_prefix(from).ok()?;
                let target = if tail.as_os_str().is_empty() {
                    to.to_path_buf()
                } else {
                    to.join(tail)
                };
                Some((path.clone(), target))
            })
            .collect();
        for (old, new) in moved {
            let Some(mut doc) = state.docs.remove(&old) else {
                continue;
            };
            if !doc.openers.is_empty() {
                self.notify_rename(&doc, &old, &new, &state.observers);
            }
            if doc.dirty {
                self.mark_dirty(&mut doc);
            }
            let _prior = state.docs.insert(new, doc);
        }
    }

    fn notify_rename(&self, doc: &Doc, old: &Path, new: &Path, observers: &[Arc<dyn DocObserver>]) {
        self.watch.unwatch(old);
        self.watch.watch(new);
        for observer in observers {
            observer.renamed(old, new);
        }
        self.outbox.send_all(
            doc.openers.iter().copied(),
            &Event::Doc {
                path: wire_path(old),
                kind: DocEventKind::Renamed,
                version: doc.version,
                dirty: Some(doc.dirty),
                changes: None,
                holder: doc.holder().cloned(),
                disk_hash: doc.observed_hash.clone(),
                disk_status: doc.disk_status,
                new_path: Some(wire_path(new)),
            },
        );
    }
    #[cfg_attr(
        not(any(test, unix)),
        expect(
            dead_code,
            reason = "Language server processes are only supported on Unix"
        )
    )]
    pub(crate) fn add_observer(&self, observer: Arc<dyn DocObserver>) {
        self.lock().observers.push(observer);
    }

    #[cfg_attr(
        not(any(test, unix)),
        expect(
            dead_code,
            reason = "Language server processes are only supported on Unix"
        )
    )]
    pub(crate) fn openers(&self, path: &Path) -> Vec<ConnId> {
        self.lock()
            .docs
            .get(path)
            .map_or_else(Vec::new, |doc| doc.openers.iter().copied().collect())
    }

    #[cfg_attr(
        not(any(test, unix)),
        expect(
            dead_code,
            reason = "Language server processes are only supported on Unix"
        )
    )]
    pub(crate) fn open_paths(&self) -> Vec<PathBuf> {
        self.lock().docs.keys().cloned().collect()
    }

    #[cfg_attr(
        not(any(test, unix)),
        expect(
            dead_code,
            reason = "Language server processes are only supported on Unix"
        )
    )]
    pub(crate) fn text(&self, path: &Path) -> Option<(i64, String)> {
        self.lock()
            .docs
            .get(path)
            .map(|doc| (doc.version, doc.text.clone()))
    }

    pub(crate) fn is_dirty(&self, path: &Path) -> bool {
        self.lock().docs.get(path).is_some_and(|doc| doc.dirty)
    }

    pub(crate) fn open_count(&self) -> usize {
        self.lock().docs.len()
    }

    pub(crate) fn open(&self, actor: &Actor, path: &Path) -> Result<DocOpenResult, EditorError> {
        let mut state = self.lock();
        if state.docs.contains_key(path) {
            self.disk_changed_locked(&mut state, path);
        }
        let State { docs, observers } = &mut *state;
        if !docs.contains_key(path) {
            if docs.len() >= MAX_OPEN_DOCS {
                return Err(EditorError::TooMany);
            }
            let doc = self.load(path)?;
            let _prior = docs.insert(path.to_path_buf(), doc);
        }
        let doc = docs.get_mut(path).ok_or_else(not_open)?;
        if doc.openers.is_empty() {
            self.watch.watch(path);
            for observer in observers.iter() {
                observer.opened(path, doc.version, &doc.text);
            }
        }
        let _added = doc.openers.insert(actor.conn);
        for observer in observers {
            observer.attached(path, actor.conn);
        }
        Ok(doc.opened(actor, path))
    }

    fn load(&self, path: &Path) -> Result<Doc, EditorError> {
        match self.recovery.load(path, timestamp()) {
            Ok(Some(recovered)) => self.restore_draft(path, recovered),
            Ok(None) => Doc::load(path),
            Err(error) => {
                diagnostic(format_args!("cannot load editor recovery file: {error}"));
                Doc::load(path)
            }
        }
    }

    fn restore_draft(&self, path: &Path, recovered: Recovered) -> Result<Doc, EditorError> {
        let (observed, status) = match load_watched(path) {
            Ok(Loaded::Text { hash, .. }) => (Some(hash), None),
            Ok(Loaded::Binary { hash }) => (Some(hash), Some(DocDiskStatus::Binary)),
            Err(FileError::TooLarge { size_bytes }) => (None, Some(read_limit(size_bytes))),
            Err(FileError::NotFound | FileError::NotAFile) => (None, None),
            Err(FileError::Io(error)) => {
                diagnostic(format_args!(
                    "cannot check disk when recovering editor draft: {error}"
                ));
                (None, None)
            }
        };
        if observed
            .as_ref()
            .is_some_and(|hash| *hash == file::hash(recovered.text.as_bytes()))
        {
            self.recovery.discard(path)?;
            return Doc::load(path);
        }
        Ok(Doc::recovered(path, recovered, observed, status))
    }

    fn mark_dirty(&self, doc: &mut Doc) {
        doc.dirty = true;
        doc.checkpointed = false;
        self.recovery_wake.request();
    }

    fn mark_disk_removed(&self, path: &Path, doc: &mut Doc) {
        doc.disk_hash = None;
        doc.observed_hash = None;
        doc.disk_status = None;
        if doc.dirty {
            self.mark_dirty(doc);
        }
        self.send(doc, path, DocEventKind::Disk, None, None);
    }

    pub(crate) fn checkpoint_pending(&self) {
        let paths: Vec<_> = self
            .lock()
            .docs
            .iter()
            .filter(|(_, doc)| doc.dirty && !doc.checkpointed && !doc.openers.is_empty())
            .map(|(path, _)| path.clone())
            .collect();
        for path in paths {
            let mut state = self.lock();
            if let Some(doc) = state.docs.get_mut(&path)
                && doc.dirty
                && !doc.checkpointed
                && !doc.openers.is_empty()
                && let Err(error) = self.checkpoint(&path, doc)
            {
                diagnostic(format_args!("cannot checkpoint editor draft: {error}"));
            }
        }
    }

    pub(crate) fn recovery_drafts(&self) -> Result<Vec<DocRecoveryEntry>, EditorError> {
        Ok(self.recovery.drafts(timestamp())?)
    }

    pub(crate) fn recovery_text(&self, id: &str) -> Result<String, EditorError> {
        self.recovery
            .draft_text(id, timestamp())?
            .ok_or(EditorError::NotFound)
    }

    pub(crate) fn sweep_recovery(&self) {
        self.recovery.sweep_now();
        self.checkpoint_pending();
        let retained: Vec<_> = self
            .lock()
            .docs
            .iter()
            .filter(|(_, doc)| doc.openers.is_empty())
            .map(|(path, _)| path.clone())
            .collect();
        for path in retained {
            self.retry_unsaved(&path);
        }
    }

    fn retry_unsaved(&self, path: &Path) {
        let mut state = self.lock();
        let Some(doc) = state
            .docs
            .get_mut(path)
            .filter(|doc| doc.openers.is_empty())
        else {
            return;
        };
        if let Err(error) = self.persist_unsaved(path, doc) {
            diagnostic(format_args!("cannot retry editor recovery file: {error}"));
            return;
        }
        let _removed = state.docs.remove(path);
    }

    pub(crate) fn close(&self, conn: ConnId, path: &Path) -> Result<(), EditorError> {
        self.detach(&mut self.lock(), conn, path)
    }

    pub(crate) fn disconnect(&self, conn: ConnId) {
        let mut state = self.lock();
        let opened: Vec<_> = state
            .docs
            .iter()
            .filter(|(_, doc)| doc.openers.contains(&conn))
            .map(|(path, _)| path.clone())
            .collect();
        for path in opened {
            if let Err(error) = self.detach(&mut state, conn, &path) {
                self.retain_unsaved(&mut state, conn, &path);
                diagnostic(format_args!("cannot store editor recovery file: {error:?}"));
            }
        }
    }

    fn retain_unsaved(&self, state: &mut State, conn: ConnId, path: &Path) {
        if let Some(doc) = state.docs.get_mut(path) {
            let _removed = doc.openers.remove(&conn);
            doc.lease = None;
            self.stop_watching(path, &state.observers);
        }
    }

    fn detach(&self, state: &mut State, conn: ConnId, path: &Path) -> Result<(), EditorError> {
        let doc = state.docs.get_mut(path).ok_or_else(not_open)?;
        doc.require_open(conn)?;
        if doc.openers.len() == 1 && doc.dirty {
            self.persist_unsaved(path, doc)?;
        }
        let _removed = doc.openers.remove(&conn);
        if doc.openers.is_empty() {
            let _removed = state.docs.remove(path);
            self.stop_watching(path, &state.observers);
            return Ok(());
        }
        if doc
            .lease
            .as_ref()
            .is_some_and(|(leased, _)| *leased == conn)
        {
            doc.lease = None;
            self.send(doc, path, DocEventKind::Lease, None, None);
        }
        Ok(())
    }

    fn persist_unsaved(&self, path: &Path, doc: &mut Doc) -> std::io::Result<()> {
        self.checkpoint(path, doc)?;
        self.recovery.unpin(path);
        Ok(())
    }

    fn checkpoint(&self, path: &Path, doc: &mut Doc) -> std::io::Result<()> {
        self.recovery
            .store(path, doc.disk_hash.as_deref(), &doc.text, timestamp())?;
        if doc.recovery_origin.as_deref() != Some(path) {
            self.discard_recovery(doc);
            doc.recovery_origin = Some(path.to_path_buf());
        }
        self.recovery.pin(path);
        doc.checkpointed = true;
        Ok(())
    }

    fn discard_recovery(&self, doc: &mut Doc) {
        if let Some(origin) = doc.recovery_origin.take()
            && let Err(error) = self.recovery.discard(&origin)
        {
            diagnostic(format_args!("cannot discard editor recovery file: {error}"));
        }
    }

    fn stop_watching(&self, path: &Path, observers: &[Arc<dyn DocObserver>]) {
        self.watch.unwatch(path);
        for observer in observers {
            observer.closed(path);
        }
    }

    pub(crate) fn lease(&self, actor: &Actor, path: &Path) -> Result<DocLeaseResult, EditorError> {
        let mut state = self.lock();
        let doc = state.docs.get_mut(path).ok_or_else(not_open)?;
        doc.require_open(actor.conn)?;
        doc.require_editable()?;
        if doc
            .lease
            .as_ref()
            .is_none_or(|(conn, _)| *conn != actor.conn)
        {
            doc.lease = Some((actor.conn, actor.holder.clone()));
            self.send(doc, path, DocEventKind::Lease, None, Some(actor.conn));
        }
        Ok(DocLeaseResult {
            version: doc.version,
            text: doc.text.clone(),
            you: actor.holder.clone(),
        })
    }

    pub(crate) fn leased_text(
        &self,
        conn: ConnId,
        path: &Path,
    ) -> Result<DocTextResult, EditorError> {
        let state = self.lock();
        let doc = state.docs.get(path).ok_or_else(not_open)?;
        doc.require_lease(conn)?;
        Ok(DocTextResult {
            version: doc.version,
            text: doc.text.clone(),
        })
    }

    pub(crate) fn change(
        &self,
        conn: ConnId,
        path: &Path,
        version: i64,
        changes: &[Change],
    ) -> Result<i64, EditorError> {
        let mut state = self.lock();
        let State { docs, observers } = &mut *state;
        let doc = docs.get_mut(path).ok_or_else(not_open)?;
        doc.require_lease(conn)?;
        doc.require_editable()?;
        if version != doc.version {
            return Err(EditorError::code(
                errors::DOC_VERSION_MISMATCH,
                "document version changed",
            ));
        }
        let mut updated = doc.text.clone();
        let observed = if observers.is_empty() {
            text::apply(&mut updated, changes).map_err(text_error)?;
            Vec::new()
        } else {
            apply_observed_changes(&mut updated, changes).map_err(text_error)?
        };
        if file::exceeds_edit_limit(&updated) {
            return Err(too_large());
        }
        doc.text = updated;
        doc.version += 1;
        self.mark_dirty(doc);
        for observer in observers {
            observer.changed(path, doc.version, &observed);
        }
        self.send(doc, path, DocEventKind::Changed, Some(changes), Some(conn));
        Ok(doc.version)
    }

    pub(crate) fn save(
        &self,
        conn: ConnId,
        path: &Path,
        base_hash: Option<&str>,
        expect_missing: bool,
    ) -> Result<String, EditorError> {
        let mut state = self.lock();
        let State { docs, observers } = &mut *state;
        let doc = docs.get_mut(path).ok_or_else(not_open)?;
        doc.require_lease(conn)?;
        doc.require_editable()?;
        let staged = StagedWrite::new(path, doc.text.as_bytes())?;
        let current = disk_hash(path)?;
        let expected = if expect_missing {
            None
        } else {
            base_hash.or(doc.disk_hash.as_deref())
        };
        if current.as_deref() != expected {
            return Err(EditorError::Conflict { disk_hash: current });
        }
        if current.is_some() {
            staged.replace(path)?;
        } else if let Err(error) = staged.create(path) {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                return Err(EditorError::Conflict {
                    disk_hash: disk_hash(path)?,
                });
            }
            return Err(error.into());
        }
        let hash = file::hash(doc.text.as_bytes());
        doc.disk_hash = Some(hash.clone());
        doc.observed_hash.clone_from(&doc.disk_hash);
        doc.disk_status = None;
        doc.dirty = false;
        self.discard_recovery(doc);
        for observer in observers {
            observer.saved(path);
        }
        self.send(doc, path, DocEventKind::Saved, None, Some(conn));
        Ok(hash)
    }

    pub(crate) fn revert(&self, conn: ConnId, path: &Path) -> Result<DocTextResult, EditorError> {
        let mut state = self.lock();
        let State { docs, observers } = &mut *state;
        let doc = docs.get_mut(path).ok_or_else(not_open)?;
        doc.require_lease(conn)?;
        let (text, hash, read_only) = load_text(path)?;
        doc.reload(text, hash, read_only);
        self.discard_recovery(doc);
        self.notify_reload(doc, path, observers, DocEventKind::Changed, Some(conn));
        Ok(DocTextResult {
            version: doc.version,
            text: doc.text.clone(),
        })
    }

    pub(crate) fn disk_changed(&self, path: &Path) {
        self.disk_changed_locked(&mut self.lock(), path);
    }

    fn disk_changed_locked(&self, state: &mut State, path: &Path) {
        let State { docs, observers } = state;
        let Some(doc) = docs.get_mut(path) else {
            return;
        };
        let (disk, status) = match load_watched(path) {
            Ok(Loaded::Text {
                text,
                hash,
                read_only,
            }) => (Some((text, hash, read_only)), None),
            Ok(Loaded::Binary { .. }) => (None, Some(DocDiskStatus::Binary)),
            Err(FileError::TooLarge { size_bytes }) => (None, Some(read_limit(size_bytes))),
            Err(FileError::NotFound | FileError::NotAFile) => (None, None),
            Err(FileError::Io(error)) => {
                diagnostic(format_args!(
                    "cannot reread watched editor document: {error}"
                ));
                return;
            }
        };
        let hash = disk.as_ref().map(|(_, hash, _)| hash.as_str());
        if hash == doc.observed_hash.as_deref() && status == doc.disk_status {
            return;
        }
        doc.observed_hash = hash.map(str::to_owned);
        doc.disk_status = status;
        if !doc.dirty
            && let Some((text, hash, read_only)) = disk
        {
            doc.reload(text, hash, read_only);
            self.notify_reload(doc, path, observers, DocEventKind::Disk, None);
        } else {
            if !doc.dirty {
                doc.disk_hash = None;
            }
            self.send(doc, path, DocEventKind::Disk, None, None);
        }
    }

    fn notify_reload(
        &self,
        doc: &Doc,
        path: &Path,
        observers: &[Arc<dyn DocObserver>],
        kind: DocEventKind,
        except: Option<ConnId>,
    ) {
        let change = Change {
            range: None,
            text: doc.text.clone(),
        };
        for observer in observers {
            observer.changed(path, doc.version, std::slice::from_ref(&change));
        }
        self.send(doc, path, kind, Some(std::slice::from_ref(&change)), except);
    }

    fn send(
        &self,
        doc: &Doc,
        path: &Path,
        kind: DocEventKind,
        changes: Option<&[Change]>,
        except: Option<ConnId>,
    ) {
        let openers = doc
            .openers
            .iter()
            .copied()
            .filter(|conn| Some(*conn) != except);
        if openers.clone().next().is_none() {
            return;
        }
        let mut event = Event::Doc {
            path: wire_path(path),
            kind,
            version: doc.version,
            dirty: Some(doc.dirty),
            changes: changes.map(<[Change]>::to_vec),
            holder: doc.holder().cloned(),
            disk_hash: doc.observed_hash.clone(),
            disk_status: doc.disk_status,
            new_path: None,
        };
        if event_size(&event) > DOC_EVENT_BYTES
            && let Event::Doc { changes, .. } = &mut event
        {
            *changes = None;
        }
        self.outbox.send_all(openers, &event);
    }
}

fn apply_observed_changes(text: &mut String, changes: &[Change]) -> Result<Vec<Change>, TextError> {
    let mut index = LineIndex::new(text);
    changes
        .iter()
        .map(|change| {
            let range = change.range.map(|range| Range {
                start: index.position(text, index.offset(text, range.start)),
                end: index.position(text, index.offset(text, range.end)),
            });
            let _edit = text::apply_change(text, &mut index, change)?;
            Ok(Change {
                range,
                text: change.text.clone(),
            })
        })
        .collect()
}

impl Doc {
    fn load(path: &Path) -> Result<Self, EditorError> {
        let (text, hash, read_only) = load_text(path)?;
        Ok(Self {
            text,
            version: 1,
            disk_hash: Some(hash.clone()),
            observed_hash: Some(hash),
            disk_status: None,
            recovery_origin: None,
            checkpointed: false,
            dirty: false,
            read_only,
            lease: None,
            openers: BTreeSet::new(),
        })
    }

    fn recovered(
        path: &Path,
        recovered: Recovered,
        observed: Option<String>,
        disk_status: Option<DocDiskStatus>,
    ) -> Self {
        Self {
            read_only: file::exceeds_edit_limit(&recovered.text),
            text: recovered.text,
            version: 1,
            observed_hash: observed,
            disk_status,
            disk_hash: recovered.disk_hash,
            recovery_origin: Some(path.to_path_buf()),
            checkpointed: true,
            dirty: true,
            lease: None,
            openers: BTreeSet::new(),
        }
    }

    fn opened(&self, actor: &Actor, path: &Path) -> DocOpenResult {
        DocOpenResult {
            path: wire_path(path),
            version: self.version,
            text: self.text.clone(),
            disk_hash: self.observed_hash.clone(),
            disk_changed: self.observed_hash != self.disk_hash,
            disk_status: self.disk_status,
            dirty: self.dirty,
            lease: self.holder().cloned(),
            you: actor.holder.clone(),
            read_only: self.read_only,
        }
    }

    fn holder(&self) -> Option<&Holder> {
        self.lease.as_ref().map(|(_, holder)| holder)
    }

    fn require_open(&self, conn: ConnId) -> Result<(), EditorError> {
        if self.openers.contains(&conn) {
            Ok(())
        } else {
            Err(not_open())
        }
    }

    fn require_lease(&self, conn: ConnId) -> Result<(), EditorError> {
        self.require_open(conn)?;
        if self
            .lease
            .as_ref()
            .is_some_and(|(leased, _)| *leased == conn)
        {
            Ok(())
        } else {
            Err(EditorError::code(
                errors::DOC_NOT_LEASED,
                "connection does not hold the editing lease",
            ))
        }
    }

    fn require_editable(&self) -> Result<(), EditorError> {
        if self.read_only {
            Err(too_large())
        } else {
            Ok(())
        }
    }

    fn reload(&mut self, text: String, hash: String, read_only: bool) {
        self.text = text;
        self.disk_hash = Some(hash.clone());
        self.observed_hash = Some(hash);
        self.disk_status = None;
        self.dirty = false;
        self.read_only = read_only;
        self.version += 1;
    }
}

fn read_limit(size_bytes: u64) -> DocDiskStatus {
    DocDiskStatus::TooLarge {
        size_bytes,
        limit_bytes: READ_MAX_BYTES,
    }
}

fn load_watched(path: &Path) -> Result<Loaded, FileError> {
    // A path can become a symlink after the original RPC scope check.
    match path.canonicalize() {
        Ok(current) if current == path => file::load(path),
        Ok(_) => Err(FileError::NotFound),
        Err(error)
            if matches!(
                error.kind(),
                std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
            ) =>
        {
            Err(FileError::NotFound)
        }
        Err(error) => Err(FileError::Io(error)),
    }
}

fn not_open() -> EditorError {
    EditorError::code(
        errors::DOC_NOT_OPEN,
        "document is not open for this connection",
    )
}

fn too_large() -> EditorError {
    EditorError::code(errors::FS_TOO_LARGE, "text exceeds the editing limit")
}

fn load_text(path: &Path) -> Result<(String, String, bool), EditorError> {
    match file::load(path)? {
        Loaded::Text {
            text,
            hash,
            read_only,
        } => Ok((text, hash, read_only)),
        Loaded::Binary { .. } => Err(EditorError::code(
            errors::FS_BINARY,
            "binary file cannot be opened as a document",
        )),
    }
}

pub(crate) fn disk_hash(path: &Path) -> Result<Option<String>, EditorError> {
    match file::load(path) {
        Ok(Loaded::Text { hash, .. } | Loaded::Binary { hash }) => Ok(Some(hash)),
        Err(FileError::NotFound) => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn text_error(error: TextError) -> EditorError {
    match error {
        TextError::InvalidRange => EditorError::code(errors::INVALID_RANGE, error.to_string()),
        TextError::IndexMismatch => {
            EditorError::Io(std::io::Error::new(std::io::ErrorKind::InvalidData, error))
        }
    }
}

#[cfg(test)]
pub(super) mod tests;
