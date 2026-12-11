use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Instant;

use krill_core::editor::file::hash;
use krill_protocol::api::Event;
use krill_protocol::editor::{DocEventKind, Holder};
use krill_protocol::rpc::RpcError;
use krill_protocol::text::{Change, Position, Range};

use super::{Actor, ConnId, DocObserver, DocStore, EditorError, Recovery, Watch};
use crate::editor::{Outbox, OutboxSub, RecoveryWork};

pub(in crate::editor) struct Fixture {
    pub(in crate::editor) dir: PathBuf,
    pub(in crate::editor) path: PathBuf,
    pub(in crate::editor) docs: Arc<DocStore>,
    outbox: Arc<Outbox>,
    observer: Arc<Recorder>,
    watch: Arc<Recorder>,
}

#[derive(Default)]
struct Recorder(Mutex<Vec<&'static str>>);

impl Recorder {
    fn record(&self, action: &'static str) {
        self.0.lock().unwrap().push(action);
    }
}

impl DocObserver for Recorder {
    fn opened(&self, _path: &Path, _version: i64, _text: &str) {
        self.record("opened");
    }
    fn changed(&self, _path: &Path, _version: i64, _changes: &[Change]) {
        self.record("changed");
    }
    fn closed(&self, _path: &Path) {
        self.record("closed");
    }
    fn saved(&self, _path: &Path) {
        self.record("saved");
    }
    fn renamed(&self, _from: &Path, _to: &Path) {
        self.record("renamed");
    }
    fn attached(&self, _path: &Path, _conn: ConnId) {
        self.record("attached");
    }
}

impl Watch for Recorder {
    fn watch(&self, _path: &Path) {
        self.record("watch");
    }
    fn unwatch(&self, _path: &Path) {
        self.record("unwatch");
    }
}

impl Fixture {
    pub(in crate::editor) fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("kd-doc-{}-{id}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        let path = dir.join("document");
        fs::write(&path, "old").unwrap();
        let outbox = Arc::new(Outbox::default());
        let observer = Arc::new(Recorder::default());
        let watch = Arc::new(Recorder::default());
        let recovery = Recovery::new(dir.join("editor-recovery"));
        let docs = DocStore::new(recovery, outbox.clone(), watch.clone());
        docs.add_observer(observer.clone());
        Self {
            dir,
            path,
            docs,
            outbox,
            observer,
            watch,
        }
    }

    pub(in crate::editor) fn opener(&self, id: u64) -> Actor {
        let actor = actor(id);
        let _opened = self.docs.open(&actor, &self.path).unwrap();
        actor
    }

    pub(in crate::editor) fn subscriber(&self, id: ConnId) -> OutboxSub {
        self.outbox.register(id, Weak::new())
    }

    pub(in crate::editor) fn observed(&self) -> Vec<&'static str> {
        self.observer.0.lock().unwrap().clone()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _cleanup = fs::remove_dir_all(&self.dir);
    }
}

pub(in crate::editor) fn actor(id: u64) -> Actor {
    Actor {
        conn: ConnId(id),
        holder: Holder {
            conn: id.to_string(),
            device: "local".into(),
        },
    }
}

pub(in crate::editor) fn replacement(text: &str) -> Change {
    Change {
        range: None,
        text: text.into(),
    }
}

fn code(error: EditorError) -> String {
    RpcError::from(error).message
}

#[test]
fn open_reports_you_and_takes_no_lease() {
    let f = Fixture::new();
    let actor = actor(1);
    let opened = f.docs.open(&actor, &f.path).unwrap();
    assert_eq!(opened.you, actor.holder);
    assert!(opened.lease.is_none() && !opened.dirty);
    assert_eq!(opened.disk_hash, Some(hash(b"old")));
}

#[test]
fn open_and_lease_event_use_the_same_wire_path() {
    let f = Fixture::new();
    let writer = f.opener(1);
    let reader = actor(2);
    let opened = f.docs.open(&reader, &f.path).unwrap();
    let events = f.subscriber(reader.conn);
    let _lease = f.docs.lease(&writer, &f.path).unwrap();
    if cfg!(windows) {
        assert!(!opened.path.starts_with(r"\\?\"));
    }
    assert_eq!(Path::new(&opened.path).canonicalize().unwrap(), f.path);
    assert!(matches!(
        events.try_recv(),
        Some(Event::Doc { kind: DocEventKind::Lease, path, .. }) if path == opened.path
    ));
}

#[test]
fn opening_a_doc_does_not_sweep_unrelated_recovery() {
    let f = Fixture::new();
    let dir = f.dir.join("editor-recovery");
    let recovery = Recovery::new(dir.clone());
    recovery
        .store(&f.dir.join("unrelated"), None, "old", 0)
        .unwrap();
    let record = fs::read_dir(&dir).unwrap().next().unwrap().unwrap().path();
    fs::File::options()
        .write(true)
        .open(&record)
        .unwrap()
        .set_modified(std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1))
        .unwrap();
    let _open = f.opener(1);
    assert!(record.is_file());
    f.docs.sweep_recovery();
    assert!(!record.exists());
}

#[test]
fn reopen_on_same_connection_resyncs() {
    let f = Fixture::new();
    let first = f.opener(1);
    assert_eq!(f.docs.open(&first, &f.path).unwrap().text, "old");
    assert_eq!(f.docs.openers(&f.path), [first.conn]);
    assert_eq!(
        *f.observer.0.lock().unwrap(),
        ["opened", "attached", "attached"]
    );
}

#[test]
fn second_device_sees_live_changes() {
    let f = Fixture::new();
    let a = f.opener(1);
    let b = f.opener(2);
    let a_events = f.subscriber(a.conn);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    let b_events = f.subscriber(b.conn);
    assert_eq!(
        f.docs
            .change(a.conn, &f.path, 1, &[replacement("한글😀")])
            .unwrap(),
        2
    );
    assert!(
        matches!(b_events.try_recv(), Some(Event::Doc {kind: DocEventKind::Changed, version: 2, dirty: Some(true), changes: Some(changes), ..}) if changes == [replacement("한글😀")])
    );
    assert!(a_events.try_recv().is_none());
    let _reverted = f.docs.revert(a.conn, &f.path).unwrap();
    assert!(matches!(
        b_events.try_recv(),
        Some(Event::Doc {
            kind: DocEventKind::Changed,
            dirty: Some(false),
            ..
        })
    ));
}

#[test]
fn only_lease_holder_can_change() {
    let f = Fixture::new();
    let a = f.opener(1);
    let b = f.opener(2);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    assert_eq!(
        code(f.docs.change(b.conn, &f.path, 1, &[]).unwrap_err()),
        "doc_not_leased"
    );
    assert_eq!(
        code(f.docs.change(ConnId(3), &f.path, 1, &[]).unwrap_err()),
        "doc_not_open"
    );
}

#[test]
fn stale_version_is_rejected() {
    let f = Fixture::new();
    let a = f.opener(1);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    let _version = f
        .docs
        .change(a.conn, &f.path, 1, &[replacement("first")])
        .unwrap();
    assert_eq!(
        code(
            f.docs
                .change(a.conn, &f.path, 1, &[replacement("stale")])
                .unwrap_err()
        ),
        "doc_version_mismatch"
    );
    assert_eq!(f.docs.text(&f.path), Some((2, "first".into())));
}

#[test]
fn inverted_range_is_invalid_range() {
    let f = Fixture::new();
    let a = f.opener(1);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    let range = Range {
        start: Position {
            line: 1,
            character: 1,
        },
        end: Position {
            line: 0,
            character: 0,
        },
    };
    let change = Change {
        range: Some(range),
        text: "x".into(),
    };
    assert_eq!(
        code(f.docs.change(a.conn, &f.path, 1, &[change]).unwrap_err()),
        "invalid_range"
    );
    assert_eq!(f.docs.text(&f.path), Some((1, "old".into())));
}

#[test]
fn lease_takeover_carries_unsaved_text() {
    let f = Fixture::new();
    let a = f.opener(1);
    let b = f.opener(2);
    let events = f.subscriber(a.conn);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    let _version = f
        .docs
        .change(a.conn, &f.path, 1, &[replacement("unsaved")])
        .unwrap();
    let takeover = f.docs.lease(&b, &f.path).unwrap();
    assert_eq!(
        (takeover.version, takeover.text, takeover.you),
        (2, "unsaved".into(), b.holder.clone())
    );
    assert!(
        matches!(events.try_recv(), Some(Event::Doc {kind: DocEventKind::Lease, holder: Some(holder), ..}) if holder == b.holder)
    );
}

#[test]
fn save_conflicts_when_disk_moved() {
    let f = Fixture::new();
    let a = f.opener(1);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    fs::write(&f.path, "agent").unwrap();
    assert!(
        matches!(f.docs.save(a.conn, &f.path, None, false), Err(EditorError::Conflict { disk_hash: Some(sum) }) if sum == hash(b"agent"))
    );
}

#[test]
fn save_with_base_hash_overwrites_after_conflict() {
    let f = Fixture::new();
    let a = f.opener(1);
    let b = f.opener(2);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    let _version = f
        .docs
        .change(a.conn, &f.path, 1, &[replacement("save me")])
        .unwrap();
    let events = f.subscriber(b.conn);
    fs::write(&f.path, "agent").unwrap();
    assert!(matches!(
        f.docs.save(a.conn, &f.path, None, false),
        Err(EditorError::Conflict { .. })
    ));
    let result = f
        .docs
        .save(a.conn, &f.path, Some(&hash(b"agent")), false)
        .unwrap();
    assert!(!f.docs.is_dirty(&f.path));
    assert_eq!(fs::read(&f.path).unwrap(), b"save me");
    assert!(
        matches!(events.try_recv(), Some(Event::Doc {kind: DocEventKind::Saved, disk_hash: Some(sum), ..}) if sum == result)
    );
    fs::write(&f.path, "again").unwrap();
    assert!(matches!(
        f.docs.save(a.conn, &f.path, Some(&hash(b"agent")), false),
        Err(EditorError::Conflict { .. })
    ));
}

#[test]
fn observer_sees_calls_in_order() {
    let f = Fixture::new();
    let a = f.opener(1);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    let _version = f
        .docs
        .change(a.conn, &f.path, 1, &[replacement("updated")])
        .unwrap();
    let _saved = f.docs.save(a.conn, &f.path, None, false).unwrap();
    f.docs.close(a.conn, &f.path).unwrap();
    assert_eq!(
        *f.observer.0.lock().unwrap(),
        ["opened", "attached", "changed", "saved", "closed"]
    );
}

#[test]
fn read_methods_copy_under_lock_and_close_releases_watch() {
    let f = Fixture::new();
    let a = f.opener(1);
    assert_eq!(f.docs.openers(&f.path), [a.conn]);
    assert_eq!(f.docs.open_paths(), std::slice::from_ref(&f.path));
    assert_eq!(f.docs.text(&f.path), Some((1, "old".into())));
    f.docs.close(a.conn, &f.path).unwrap();
    assert_eq!(f.docs.open_count(), 0);
    assert_eq!(*f.watch.0.lock().unwrap(), ["watch", "unwatch"]);
}

#[test]
fn two_hundred_and_first_doc_is_refused() {
    let f = Fixture::new();
    let a = actor(1);
    for index in 0..200 {
        let file = f.dir.join(index.to_string());
        fs::write(&file, "x").unwrap();
        let _doc = f.docs.open(&a, &file).unwrap();
    }
    assert!(matches!(
        f.docs.open(&a, &f.path),
        Err(EditorError::TooMany)
    ));
}

#[test]
fn large_change_event_omits_changes() {
    let f = Fixture::new();
    let a = f.opener(1);
    let b = f.opener(2);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    let events = f.subscriber(b.conn);
    let _version = f
        .docs
        .change(
            a.conn,
            &f.path,
            1,
            &[replacement(&"x".repeat((4 << 20) + 1))],
        )
        .unwrap();
    assert!(matches!(
        events.try_recv(),
        Some(Event::Doc {
            kind: DocEventKind::Changed,
            changes: None,
            ..
        })
    ));
}

#[test]
fn disk_change_reloads_clean_and_flags_dirty() {
    let f = Fixture::new();
    let a = f.opener(1);
    let seen = f.subscriber(a.conn);
    fs::write(&f.path, "fresh").unwrap();
    f.docs.disk_changed(&f.path);
    assert!(
        matches!(seen.try_recv(), Some(Event::Doc {kind: DocEventKind::Disk, version: 2, changes: Some(changes), ..}) if changes == [replacement("fresh")])
    );
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    let _version = f
        .docs
        .change(a.conn, &f.path, 2, &[replacement("unsaved")])
        .unwrap();
    fs::write(&f.path, "again").unwrap();
    f.docs.disk_changed(&f.path);
    assert!(
        matches!(seen.try_recv(), Some(Event::Doc {kind: DocEventKind::Disk, version: 3, changes: None, disk_hash: Some(sum), ..}) if sum == hash(b"again"))
    );
    assert!(matches!(
        f.docs.save(a.conn, &f.path, None, false),
        Err(EditorError::Conflict { .. })
    ));
    fs::remove_file(&f.path).unwrap();
    f.docs.disk_changed(&f.path);
    assert!(matches!(
        seen.try_recv(),
        Some(Event::Doc {
            kind: DocEventKind::Disk,
            disk_hash: None,
            ..
        })
    ));
    assert_eq!(f.docs.text(&f.path), Some((3, "unsaved".into())));
}

#[test]
fn closing_dirty_doc_writes_recovery_and_reopen_restores() {
    let f = Fixture::new();
    let first = f.opener(1);
    let _lease = f.docs.lease(&first, &f.path).unwrap();
    let _version = f
        .docs
        .change(first.conn, &f.path, 1, &[replacement("unsaved 한글😀")])
        .unwrap();
    f.docs.close(first.conn, &f.path).unwrap();
    let recovery = f.dir.join("editor-recovery");
    assert_eq!(fs::read_dir(&recovery).unwrap().count(), 1);
    let restored = f.docs.open(&actor(2), &f.path).unwrap();
    assert!(restored.dirty);
    assert_eq!(restored.text, "unsaved 한글😀");
    assert_eq!(restored.disk_hash, Some(hash(b"old")));
    assert_eq!(fs::read_dir(&recovery).unwrap().count(), 1);
}

#[test]
fn restored_recovery_survives_another_restart_until_save_or_revert() {
    for save in [true, false] {
        let f = Fixture::new();
        let first = f.opener(1);
        let _lease = f.docs.lease(&first, &f.path).unwrap();
        let _version = f
            .docs
            .change(first.conn, &f.path, 1, &[replacement("unsaved")])
            .unwrap();
        f.docs.close(first.conn, &f.path).unwrap();
        assert_eq!(f.docs.open(&actor(2), &f.path).unwrap().text, "unsaved");
        // A second process has no in-memory buffer to fall back to.
        let dir = f.dir.join("editor-recovery");
        let restarted = DocStore::new(
            Recovery::new(dir.clone()),
            f.outbox.clone(),
            f.watch.clone(),
        );
        let second = actor(3);
        assert_eq!(restarted.open(&second, &f.path).unwrap().text, "unsaved");
        let _lease = restarted.lease(&second, &f.path).unwrap();
        if save {
            let _hash = restarted.save(second.conn, &f.path, None, false).unwrap();
        } else {
            let _text = restarted.revert(second.conn, &f.path).unwrap();
        }
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
    }
}

#[test]
fn recovery_sweep_retries_unsaved_disconnects() {
    let f = Fixture::new();
    let a = f.opener(1);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    let _version = f
        .docs
        .change(a.conn, &f.path, 1, &[replacement("unsaved")])
        .unwrap();
    let dir = f.dir.join("editor-recovery");
    fs::write(&dir, b"obstruction").unwrap();
    f.docs.disconnect(a.conn);
    assert_eq!(f.docs.open_count(), 1);
    assert!(f.docs.openers(&f.path).is_empty());
    fs::remove_file(&dir).unwrap();
    f.docs.sweep_recovery();
    assert_eq!(f.docs.open_count(), 0);
    assert_eq!(f.docs.open(&actor(2), &f.path).unwrap().text, "unsaved");
}

#[test]
fn recovered_buffer_conflicts_when_disk_moved_on() {
    let f = Fixture::new();
    let first = f.opener(1);
    let _lease = f.docs.lease(&first, &f.path).unwrap();
    let _version = f
        .docs
        .change(first.conn, &f.path, 1, &[replacement("unsaved")])
        .unwrap();
    f.docs.disconnect(first.conn);
    fs::write(&f.path, "agent").unwrap();
    let second = f.opener(2);
    let lease = f.docs.lease(&second, &f.path).unwrap();
    assert_eq!(lease.text, "unsaved");
    assert!(
        matches!(f.docs.save(second.conn, &f.path, None, false), Err(EditorError::Conflict { disk_hash: Some(sum) }) if sum == hash(b"agent"))
    );
}

#[test]
fn clean_close_writes_nothing() {
    let f = Fixture::new();
    let first = f.opener(1);
    f.docs.close(first.conn, &f.path).unwrap();
    assert!(!f.dir.join("editor-recovery").exists());
}

#[test]
#[cfg(unix)]
fn watched_path_replaced_by_symlink_does_not_load_target() {
    let f = Fixture::new();
    let a = f.opener(1);
    let events = f.subscriber(a.conn);
    let target = f.dir.join("other");
    fs::write(&target, "unrelated disk contents").unwrap();
    fs::remove_file(&f.path).unwrap();
    std::os::unix::fs::symlink(target, &f.path).unwrap();
    f.docs.disk_changed(&f.path);
    assert_eq!(f.docs.text(&f.path), Some((1, "old".into())));
    assert!(matches!(
        events.try_recv(),
        Some(Event::Doc {
            kind: DocEventKind::Disk,
            changes: None,
            disk_hash: None,
            ..
        })
    ));
}

#[test]
fn restart_recovers_an_open_draft_and_compares_the_current_disk_hash() {
    let f = Fixture::new();
    let first = f.opener(1);
    let _lease = f.docs.lease(&first, &f.path).unwrap();
    let _version = f
        .docs
        .change(first.conn, &f.path, 1, &[replacement("draft")])
        .unwrap();
    f.docs.sweep_recovery();
    fs::write(&f.path, "different disk text").unwrap();
    let restarted = DocStore::new(
        Recovery::new(f.dir.join("editor-recovery")),
        f.outbox.clone(),
        f.watch.clone(),
    );
    let snapshot = restarted.open(&actor(2), &f.path).unwrap();
    assert_eq!(snapshot.text, "draft");
    assert!(snapshot.dirty);
    assert!(snapshot.disk_changed);
    assert_eq!(snapshot.disk_hash, Some(hash(b"different disk text")));
}

#[test]
fn checkpoint_coalesces_document_changes_and_save_removes_it() {
    let f = Fixture::new();
    let actor = f.opener(1);
    let _lease = f.docs.lease(&actor, &f.path).unwrap();
    let version = f
        .docs
        .change(actor.conn, &f.path, 1, &[replacement("one")])
        .unwrap();
    let _version = f
        .docs
        .change(actor.conn, &f.path, version, &[replacement("two")])
        .unwrap();
    assert!(f.docs.recovery_drafts().unwrap().is_empty());
    assert_eq!(
        f.docs.recovery_wake.wait(
            Instant::now() + std::time::Duration::from_secs(1),
            std::time::Duration::ZERO,
        ),
        Some(RecoveryWork::Checkpoint)
    );
    f.docs.checkpoint_pending();
    let drafts = f.docs.recovery_drafts().unwrap();
    assert_eq!(drafts.len(), 1);
    assert_eq!(
        f.docs.recovery_text(&drafts.first().unwrap().id).unwrap(),
        "two"
    );
    f.docs.checkpoint_pending();
    assert_eq!(f.docs.recovery_drafts().unwrap(), drafts);
    let _hash = f.docs.save(actor.conn, &f.path, None, false).unwrap();
    assert!(f.docs.recovery_drafts().unwrap().is_empty());
}
