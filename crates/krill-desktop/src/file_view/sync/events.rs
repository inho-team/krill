//! Document events from the daemon and what closing an edited document waits for.
//!
//! The daemon sends an event to every connection that has the document open when
//! another connection edits it, takes the lease, or saves it, and when the file on
//! disk changes, is deleted, or moves. Events catch the view up between its own
//! calls; when one does not follow on from the version the view has, the view
//! reads the document again with `doc.open`.

use krill_protocol::api::Event;
use krill_protocol::editor::{DocDiskStatus, DocEventKind, Holder};
use krill_protocol::text::Change;

use super::{Disk, Flight, Notice, SaveState, Sync};

/// One `doc` event, without the path it is routed by.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct DocEvent {
    pub(crate) kind: DocEventKind,
    pub(crate) version: i64,
    pub(crate) dirty: Option<bool>,
    pub(crate) changes: Option<Vec<Change>>,
    pub(crate) holder: Option<Holder>,
    pub(crate) disk_hash: Option<String>,
    pub(crate) disk_status: Option<DocDiskStatus>,
    pub(crate) new_path: Option<String>,
}

impl DocEvent {
    /// Splits a `doc` event into the path it concerns and the rest; `None` for other events.
    pub(crate) fn from_event(event: Event) -> Option<(String, Self)> {
        let Event::Doc {
            path,
            kind,
            version,
            dirty,
            changes,
            holder,
            disk_hash,
            disk_status,
            new_path,
        } = event
        else {
            return None;
        };
        let event = Self {
            kind,
            version,
            dirty,
            changes,
            holder,
            disk_hash,
            disk_status,
            new_path,
        };
        Some((path, event))
    }
}

/// What the view does with its text after an event.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Update {
    /// The text stays; any catching up goes through the next call.
    Keep,
    /// Apply another connection's changes, which follow on from the text shown.
    Apply(Vec<Change>),
    /// The document moved to this path.
    Renamed(String),
}

/// How the user chose to close a document with unsaved changes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Closing {
    Save,
    /// Put the file on disk back into the buffer, so no draft of the changes is kept.
    Discard,
}

/// Where closing an edited document stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CloseStep {
    /// A save or revert is still under way.
    Wait,
    /// The document may close.
    Close,
    /// Saving failed; the view stays open with the reason on screen.
    Stay,
}

impl Sync {
    /// Takes a document event and says what happens to the text shown.
    pub(crate) fn event(&mut self, event: DocEvent) -> Update {
        if event.disk_status.is_some() || event.kind == DocEventKind::Disk {
            self.status = event.disk_status;
        }
        match event.kind {
            DocEventKind::Lease => {
                self.lease_moved(event.holder);
                Update::Keep
            }
            DocEventKind::Changed => self.changed_elsewhere(event),
            DocEventKind::Disk => self.disk_moved(event),
            DocEventKind::Saved => {
                self.saved_elsewhere(event.disk_hash);
                Update::Keep
            }
            DocEventKind::Renamed => event.new_path.map_or(Update::Keep, Update::Renamed),
        }
    }

    /// Whether the user should be asked before closing: changes this view made are unsaved.
    ///
    /// Unsaved text another session left is kept by the daemon as a draft, so it closes quietly.
    pub(crate) fn needs_close_confirm(&self) -> bool {
        self.dirty && !self.read_only && (self.leased() || !self.pending.is_empty())
    }

    /// Starts closing with the user's choice.
    pub(crate) fn close_with(&mut self, closing: Closing) {
        match closing {
            Closing::Save => self.want_save(),
            Closing::Discard => self.want_revert(),
        }
    }

    /// Where closing with `closing` stands after the latest answer.
    pub(crate) fn close_step(&self, closing: Closing) -> CloseStep {
        match closing {
            Closing::Discard => {
                // A failed revert still closes: the daemon keeps the text as a draft.
                if self.wants.revert || self.flight == Some(Flight::Revert) {
                    CloseStep::Wait
                } else {
                    CloseStep::Close
                }
            }
            Closing::Save => match &self.save {
                SaveState::Conflict | SaveState::Elsewhere | SaveState::Failed(_) => {
                    CloseStep::Stay
                }
                SaveState::Saving => CloseStep::Wait,
                SaveState::Saved | SaveState::Idle if self.dirty => CloseStep::Wait,
                SaveState::Saved | SaveState::Idle => CloseStep::Close,
            },
        }
    }

    fn lease_moved(&mut self, holder: Option<Holder>) {
        let lost = self.leased() && holder.as_ref() != Some(&self.you);
        self.holder = holder;
        self.checked = false;
        if lost {
            // Changes not yet sent can no longer reach the daemon; show its text again.
            self.pending.clear();
            self.wants.take_over = false;
            self.wants.revert = false;
            self.wants.overwrite = false;
            self.give_up_save(SaveState::Elsewhere);
            self.notice = Some(Notice::LeaseLost);
            self.wants.reload = true;
        }
    }

    fn changed_elsewhere(&mut self, event: DocEvent) -> Update {
        if event.version <= self.version {
            return Update::Keep;
        }
        let in_step =
            self.pending.is_empty() && self.flight.is_none() && event.version == self.version + 1;
        let (true, Some(changes), Some(dirty)) = (in_step, event.changes, event.dirty) else {
            self.wants.resync = true;
            return Update::Keep;
        };
        self.version = event.version;
        self.dirty = dirty;
        if !dirty {
            // A revert or save elsewhere: the text is the file on disk again.
            self.observed = event.disk_hash;
            self.disk = disk_state(self.observed.as_ref(), self.status);
        }
        Update::Apply(changes)
    }

    fn disk_moved(&mut self, event: DocEvent) -> Update {
        self.observed = event.disk_hash;
        if disk_state(self.observed.as_ref(), self.status) == Disk::Deleted {
            self.disk = Disk::Deleted;
            return Update::Keep;
        }
        if self.dirty {
            self.disk = Disk::Changed;
            return Update::Keep;
        }
        // The daemon already loaded the unedited buffer from disk; follow quietly.
        let in_step = self.flight.is_none() && event.version == self.version + 1;
        match event.changes {
            Some(changes) if in_step => {
                self.version = event.version;
                self.disk = Disk::InSync;
                Update::Apply(changes)
            }
            _ => {
                self.wants.resync = true;
                Update::Keep
            }
        }
    }

    fn saved_elsewhere(&mut self, hash: Option<String>) {
        self.observed = hash;
        self.disk = Disk::InSync;
        self.status = None;
        self.dirty = !self.pending.is_empty() || self.flight == Some(Flight::Change);
        if self.save == SaveState::Conflict {
            self.save = SaveState::Idle;
        }
    }
}

/// The disk state for a reported hash: no hash and no reason means the file is gone.
fn disk_state(hash: Option<&String>, status: Option<DocDiskStatus>) -> Disk {
    if hash.is_none() && status.is_none() {
        Disk::Deleted
    } else {
        Disk::InSync
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::editor::{DocLeaseResult, DocOpenResult};
    use krill_protocol::errors::FS_CONFLICT;
    use krill_protocol::text::{Position, Range};

    use super::super::{Answer, Blocked, Failure, Request};
    use super::*;

    fn holder(conn: &str, device: &str) -> Holder {
        Holder {
            conn: conn.to_owned(),
            device: device.to_owned(),
        }
    }

    fn me() -> Holder {
        holder("1", "local")
    }

    fn opened(version: i64, lease: Option<Holder>, dirty: bool) -> DocOpenResult {
        DocOpenResult {
            path: "/r/a.rs".to_owned(),
            version,
            text: "base".to_owned(),
            disk_hash: Some("h".to_owned()),
            disk_changed: false,
            disk_status: None,
            dirty,
            lease,
            you: me(),
            read_only: false,
        }
    }

    fn typed(text: &str) -> Vec<Change> {
        let at = Position {
            line: 0,
            character: 0,
        };
        vec![Change {
            range: Some(Range { start: at, end: at }),
            text: text.to_owned(),
        }]
    }

    fn event(kind: DocEventKind, version: i64) -> DocEvent {
        DocEvent {
            kind,
            version,
            dirty: Some(true),
            changes: None,
            holder: None,
            disk_hash: Some("h".to_owned()),
            disk_status: None,
            new_path: None,
        }
    }

    /// A view holding the lease with `text` typed and sent.
    fn editing(text: &str) -> Sync {
        let mut sync = Sync::new(&opened(1, Some(me()), false));
        sync.edited(typed(text));
        let _change = sync.next();
        let _none = sync.answer(Answer::Changed(2));
        sync
    }

    #[test]
    fn 다른_기기가_임대를_가져가면_바로_막고_다시_불러온다() {
        let mut sync = editing("a");
        sync.edited(typed("b"));
        let mut taken = event(DocEventKind::Lease, 2);
        taken.holder = Some(holder("7", "phone"));
        assert_eq!(sync.event(taken), Update::Keep);
        assert_eq!(sync.notice(), Some(&Notice::LeaseLost));
        // The unsent edit is dropped and the daemon's text comes back.
        assert_eq!(sync.next(), Some(Request::Reload));
        let mut theirs = opened(2, Some(holder("7", "phone")), true);
        theirs.text = "a".to_owned();
        let text = sync.answer(Answer::Opened(Box::new(theirs)));
        assert_eq!(text.as_deref(), Some("a"));
        assert!(matches!(sync.blocked(), Some(Blocked::Elsewhere(_))));
        assert!(!sync.needs_close_confirm());
    }

    #[test]
    fn 임대가_풀린_것만으로는_편집을_막지_않는다() {
        let mut sync = Sync::new(&opened(1, Some(holder("7", "phone")), false));
        assert!(sync.blocked().is_some());
        assert_eq!(sync.event(event(DocEventKind::Lease, 1)), Update::Keep);
        assert_eq!(sync.blocked(), None);
        assert_eq!(sync.next(), None);
    }

    #[test]
    fn 다른_기기의_편집은_이어지면_그대로_반영한다() {
        let mut sync = Sync::new(&opened(3, Some(holder("7", "phone")), false));
        let mut changed = event(DocEventKind::Changed, 4);
        changed.changes = Some(typed("x"));
        assert_eq!(sync.event(changed.clone()), Update::Apply(typed("x")));
        assert!(sync.dirty());
        // An event already seen changes nothing.
        assert_eq!(sync.event(changed), Update::Keep);
        // A gap in versions reads the document again instead.
        let mut skipped = event(DocEventKind::Changed, 6);
        skipped.changes = Some(typed("y"));
        assert_eq!(sync.event(skipped), Update::Keep);
        assert_eq!(sync.next(), Some(Request::Resync));
        let mut fresh = opened(6, Some(holder("7", "phone")), true);
        fresh.text = "xy".to_owned();
        assert_eq!(
            sync.answer(Answer::Opened(Box::new(fresh))).as_deref(),
            Some("xy")
        );
        // No edit of ours was lost, so nothing to tell.
        assert_eq!(sync.notice(), None);
    }

    #[test]
    fn 다시_읽어도_버전이_같으면_글을_그대로_둔다() {
        let mut sync = editing("a");
        sync.edited(typed("b"));
        sync.want_resync();
        assert_eq!(sync.next(), Some(Request::Resync));
        let same = opened(2, Some(me()), true);
        assert_eq!(sync.answer(Answer::Opened(Box::new(same))), None);
        assert!(sync.dirty());
        assert!(matches!(
            sync.next(),
            Some(Request::Change { version: 2, .. })
        ));
    }

    #[test]
    fn 저장하지_않은_편집이_없으면_디스크_변경을_조용히_따른다() {
        let mut sync = Sync::new(&opened(1, None, false));
        let mut disk = event(DocEventKind::Disk, 2);
        disk.dirty = Some(false);
        disk.changes = Some(vec![Change {
            range: None,
            text: "new".to_owned(),
        }]);
        assert!(matches!(sync.event(disk), Update::Apply(_)));
        assert_eq!(sync.disk(), Disk::InSync);
        assert_eq!(sync.notice(), None);
        assert_eq!(sync.next(), None);
    }

    #[test]
    fn 저장하지_않은_편집이_있으면_디스크_변경을_알리고_덮어쓸_수_있다() {
        let mut sync = editing("a");
        let mut disk = event(DocEventKind::Disk, 2);
        disk.disk_hash = Some("disk2".to_owned());
        assert_eq!(sync.event(disk), Update::Keep);
        assert_eq!(sync.disk(), Disk::Changed);
        assert!(sync.can_resolve());
        // An ordinary save lets the daemon compare with its own base and fail.
        sync.want_save();
        assert_eq!(
            sync.next(),
            Some(Request::Save {
                base_hash: None,
                expect_missing: false
            })
        );
        let conflict = Answer::Failed(Failure {
            code: Some(FS_CONFLICT.to_owned()),
            text: FS_CONFLICT.to_owned(),
            disk_hash: Some("disk3".to_owned()),
        });
        let _none = sync.answer(conflict);
        assert_eq!(sync.save_state(), &SaveState::Conflict);
        // Overwriting expects exactly what the conflict reported on disk.
        sync.want_overwrite();
        assert_eq!(
            sync.next(),
            Some(Request::Save {
                base_hash: Some("disk3".to_owned()),
                expect_missing: false
            })
        );
        let _none = sync.answer(Answer::Saved("mine".to_owned()));
        assert_eq!(sync.disk(), Disk::InSync);
        assert!(!sync.dirty());
    }

    #[test]
    fn 디스크_내용으로_되돌리면_편집을_버리고_디스크_글을_쓴다() {
        let mut sync = editing("a");
        sync.edited(typed("b"));
        let mut disk = event(DocEventKind::Disk, 2);
        disk.disk_hash = Some("disk2".to_owned());
        let _keep = sync.event(disk);
        sync.want_revert();
        // The queued edit is dropped rather than sent.
        assert_eq!(sync.next(), Some(Request::Revert));
        let reverted = Answer::Reverted {
            version: 3,
            text: "disk".to_owned(),
        };
        assert_eq!(sync.answer(reverted).as_deref(), Some("disk"));
        assert_eq!(sync.disk(), Disk::InSync);
        assert!(!sync.dirty());
        assert_eq!(sync.next(), None);
    }

    #[test]
    fn 임대가_없으면_되돌리기_전에_임대를_받는다() {
        let mut sync = Sync::new(&opened(1, None, true));
        assert!(sync.restored());
        sync.want_revert();
        assert_eq!(sync.next(), Some(Request::Check));
        let _none = sync.answer(Answer::Opened(Box::new(opened(1, None, true))));
        assert_eq!(sync.next(), Some(Request::Lease));
        let leased = Answer::Leased(DocLeaseResult {
            version: 1,
            text: "base".to_owned(),
            you: me(),
        });
        assert_eq!(sync.answer(leased), None);
        assert_eq!(sync.next(), Some(Request::Revert));
        let reverted = Answer::Reverted {
            version: 2,
            text: "disk".to_owned(),
        };
        let _text = sync.answer(reverted);
        assert!(!sync.restored());
    }

    #[test]
    fn 지워진_파일은_저장하면_다시_만든다() {
        let mut sync = editing("a");
        let mut gone = event(DocEventKind::Disk, 2);
        gone.disk_hash = None;
        let _keep = sync.event(gone);
        assert_eq!(sync.disk(), Disk::Deleted);
        sync.want_save();
        assert_eq!(
            sync.next(),
            Some(Request::Save {
                base_hash: None,
                expect_missing: true
            })
        );
        let _none = sync.answer(Answer::Saved("again".to_owned()));
        assert_eq!(sync.disk(), Disk::InSync);
        // An unedited view of a deleted file can still save it back.
        let mut clean = Sync::new(&opened(1, Some(me()), false));
        let mut gone = event(DocEventKind::Disk, 1);
        gone.disk_hash = None;
        let _keep = clean.event(gone);
        clean.want_save();
        assert!(matches!(
            clean.next(),
            Some(Request::Save {
                expect_missing: true,
                ..
            })
        ));
    }

    #[test]
    fn 저장_충돌에서_파일이_없으면_지워진_것으로_본다() {
        let mut sync = editing("a");
        sync.want_save();
        let _save = sync.next();
        let conflict = Answer::Failed(Failure {
            code: Some(FS_CONFLICT.to_owned()),
            text: FS_CONFLICT.to_owned(),
            disk_hash: None,
        });
        let _none = sync.answer(conflict);
        assert_eq!(sync.disk(), Disk::Deleted);
        sync.want_overwrite();
        assert_eq!(
            sync.next(),
            Some(Request::Save {
                base_hash: None,
                expect_missing: true
            })
        );
    }

    #[test]
    fn 다른_기기가_저장하면_저장한_상태가_된다() {
        let mut sync = Sync::new(&opened(1, Some(holder("7", "phone")), true));
        sync.saved_elsewhere(Some("h2".to_owned()));
        assert!(!sync.dirty());
        assert_eq!(sync.disk(), Disk::InSync);
        let mut renamed = event(DocEventKind::Renamed, 1);
        renamed.new_path = Some("/r/b.rs".to_owned());
        assert_eq!(sync.event(renamed), Update::Renamed("/r/b.rs".to_owned()));
    }

    #[test]
    fn 닫기_확인은_이_창의_저장하지_않은_편집만_묻는다() {
        assert!(!Sync::new(&opened(1, Some(me()), false)).needs_close_confirm());
        assert!(editing("a").needs_close_confirm());
        // A draft left by an earlier session stays with the daemon.
        assert!(!Sync::new(&opened(1, None, true)).needs_close_confirm());
        assert!(!Sync::new(&opened(1, Some(holder("7", "phone")), true)).needs_close_confirm());
    }

    #[test]
    fn 저장하고_닫기는_저장이_끝나야_닫고_실패하면_남는다() {
        let mut sync = editing("a");
        sync.close_with(Closing::Save);
        assert_eq!(sync.close_step(Closing::Save), CloseStep::Wait);
        let _save = sync.next();
        let _none = sync.answer(Answer::Saved("h2".to_owned()));
        assert_eq!(sync.close_step(Closing::Save), CloseStep::Close);
        let mut failing = editing("a");
        failing.close_with(Closing::Save);
        let _save = failing.next();
        let _none = failing.answer(Answer::Failed(Failure {
            code: Some(FS_CONFLICT.to_owned()),
            text: FS_CONFLICT.to_owned(),
            disk_hash: Some("x".to_owned()),
        }));
        assert_eq!(failing.close_step(Closing::Save), CloseStep::Stay);
    }

    #[test]
    fn 저장하지_않고_닫기는_되돌리기가_끝나면_닫는다() {
        let mut sync = editing("a");
        sync.close_with(Closing::Discard);
        assert_eq!(sync.close_step(Closing::Discard), CloseStep::Wait);
        assert_eq!(sync.next(), Some(Request::Revert));
        assert_eq!(sync.close_step(Closing::Discard), CloseStep::Wait);
        let _failed = sync.answer(Answer::Failed(Failure {
            code: None,
            text: "boom".to_owned(),
            disk_hash: None,
        }));
        // Even a failed revert closes; the daemon keeps the text as a draft.
        assert_eq!(sync.close_step(Closing::Discard), CloseStep::Close);
        assert_eq!(
            sync.notice(),
            Some(&Notice::RevertFailed("boom".to_owned()))
        );
    }

    #[test]
    fn 디스크_상태_변화는_알림_이유를_바꾼다() {
        let mut sync = Sync::new(&opened(1, None, true));
        let mut binary = event(DocEventKind::Disk, 1);
        binary.disk_status = Some(DocDiskStatus::Binary);
        let _keep = sync.event(binary);
        assert_eq!(sync.disk_status(), Some(DocDiskStatus::Binary));
        assert_eq!(sync.disk(), Disk::Changed);
        let _keep = sync.event(event(DocEventKind::Disk, 1));
        assert_eq!(sync.disk_status(), None);
    }

    #[test]
    fn 문서_이벤트만_골라_경로와_나눈다() {
        let doc = Event::Doc {
            path: "/r/a.rs".to_owned(),
            kind: DocEventKind::Saved,
            version: 2,
            dirty: Some(false),
            changes: None,
            holder: None,
            disk_hash: Some("h".to_owned()),
            disk_status: None,
            new_path: None,
        };
        let (path, event) = DocEvent::from_event(doc).unwrap();
        assert_eq!(path, "/r/a.rs");
        assert_eq!(event.kind, DocEventKind::Saved);
        assert_eq!(DocEvent::from_event(Event::Missed), None);
    }
}
