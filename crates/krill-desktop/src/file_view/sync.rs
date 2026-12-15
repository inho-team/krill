//! Order of the daemon calls that keep an edited document in step: lease, change, save.
//!
//! The view asks [`Sync::next`] for the call to make and reports its answer with
//! [`Sync::answer`]; only one call is in flight at a time, so changes reach the
//! daemon in the order they were made. Edits made while a call is in flight are
//! queued and sent together in the next `doc.change`.
//!
//! The editing lease is taken on the first edit. A `doc.open` first rechecks who
//! holds it, so a lease another device took after this view opened is never taken
//! over silently; taking it from another device needs [`Sync::take_over`].
//!
//! The daemon's document events (see the `events` module) keep the lease holder,
//! the version, and the state of the file on disk current between calls.

mod events;

use krill_protocol::editor::{DocDiskStatus, DocLeaseResult, DocOpenResult, Holder};
use krill_protocol::errors::{DOC_NOT_LEASED, DOC_VERSION_MISMATCH, FS_CONFLICT, FS_TOO_LARGE};
use krill_protocol::text::Change;

pub(crate) use self::events::{CloseStep, Closing, DocEvent, Update};

/// The next daemon call to make.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Request {
    /// `doc.open`, to see who holds the lease before taking it.
    Check,
    /// `doc.lease`.
    Lease,
    /// `doc.change` of `changes` made on `version`.
    Change { version: i64, changes: Vec<Change> },
    /// `doc.save`, expecting the file on disk to have `base_hash`, or the buffer's
    /// own save base when `None`; `expect_missing` only creates a missing file.
    Save {
        base_hash: Option<String>,
        expect_missing: bool,
    },
    /// `doc.revert`, to load the file on disk into the buffer.
    Revert,
    /// `doc.open`, to start over from the daemon's text after a rejected call.
    Reload,
    /// `doc.open`, to catch up after document events were missed; keeps the text
    /// when the daemon's version is the one the view has.
    Resync,
}

/// A failed call: the daemon's error code, if any, and words for the user.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Failure {
    pub(crate) code: Option<String>,
    pub(crate) text: String,
    /// Hash of the file on disk that an `fs_conflict` reports; `None` when it is missing.
    pub(crate) disk_hash: Option<String>,
}

/// The answer to the call in flight.
#[derive(Debug)]
pub(crate) enum Answer {
    /// `doc.open` answered a [`Request::Check`] or [`Request::Reload`].
    Opened(Box<DocOpenResult>),
    Leased(DocLeaseResult),
    /// `doc.change` answered with the new version.
    Changed(i64),
    /// `doc.save` succeeded with the new disk hash.
    Saved(String),
    /// `doc.revert` loaded the disk file as `text` at `version`.
    Reverted {
        version: i64,
        text: String,
    },
    Failed(Failure),
}

/// Why typing does nothing right now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Blocked {
    /// The daemon will not edit this file.
    ReadOnly,
    /// Another connection holds the editing lease.
    Elsewhere(Holder),
    /// The text is being reloaded from the daemon.
    Busy,
    /// Reloading failed; the text may not match the daemon's.
    Broken(String),
}

/// Something that happened to the text that the user should know about.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Notice {
    /// The text was replaced by the daemon's; unsent edits were dropped.
    Reloaded,
    /// Another connection took the lease; unsent edits were dropped.
    LeaseLost,
    /// The daemon refused a call.
    Rejected(String),
    /// Loading the file on disk into the buffer failed.
    RevertFailed(String),
}

/// How the file on disk compares with the text the buffer was loaded from or saved as.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum Disk {
    #[default]
    InSync,
    /// The file changed on disk and the buffer kept its own text.
    Changed,
    /// The file is gone from disk.
    Deleted,
}

/// Where the last save stands.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) enum SaveState {
    #[default]
    Idle,
    Saving,
    Saved,
    /// The file on disk changed since it was opened or last saved.
    Conflict,
    /// Another connection holds the lease.
    Elsewhere,
    Failed(String),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Flight {
    Check,
    Lease,
    Change,
    Save,
    Revert,
    Reload,
    Resync,
}

/// Calls waiting to be made.
#[derive(Clone, Copy, Debug, Default)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "Independent requests the user or the daemon can raise at once"
)]
struct Wants {
    save: bool,
    /// The waiting save writes over whatever is on disk now.
    overwrite: bool,
    revert: bool,
    take_over: bool,
    reload: bool,
    resync: bool,
}

/// Lease, version, and queued changes of one document on one connection.
#[derive(Debug)]
pub(crate) struct Sync {
    you: Holder,
    holder: Option<Holder>,
    /// Daemon version the sent changes apply to.
    version: i64,
    /// Hash of the file on disk as last reported; an overwrite expects it.
    observed: Option<String>,
    disk: Disk,
    /// Why the file on disk cannot be loaded, while the buffer keeps its text.
    status: Option<DocDiskStatus>,
    read_only: bool,
    dirty: bool,
    /// Whether a `doc.open` since the last lease call found the lease free.
    checked: bool,
    pending: Vec<Change>,
    flight: Option<Flight>,
    wants: Wants,
    save: SaveState,
    notice: Option<Notice>,
    broken: Option<String>,
}

impl Sync {
    /// Starts from what `doc.open` returned.
    pub(crate) fn new(opened: &DocOpenResult) -> Self {
        Self {
            you: opened.you.clone(),
            holder: opened.lease.clone(),
            version: opened.version,
            observed: opened.disk_hash.clone(),
            disk: disk_of(opened),
            status: opened.disk_status,
            read_only: opened.read_only,
            dirty: opened.dirty,
            checked: false,
            pending: Vec::new(),
            flight: None,
            wants: Wants::default(),
            save: SaveState::Idle,
            notice: None,
            broken: None,
        }
    }

    fn leased(&self) -> bool {
        self.holder.as_ref() == Some(&self.you)
    }

    /// The other connection holding the lease, if any.
    pub(crate) fn elsewhere(&self) -> Option<&Holder> {
        self.holder.as_ref().filter(|holder| **holder != self.you)
    }

    /// Why typing does nothing now, or `None` when it may edit.
    pub(crate) fn blocked(&self) -> Option<Blocked> {
        if self.read_only {
            return Some(Blocked::ReadOnly);
        }
        if let Some(reason) = &self.broken {
            return Some(Blocked::Broken(reason.clone()));
        }
        if self.wants.reload || self.flight == Some(Flight::Reload) {
            return Some(Blocked::Busy);
        }
        self.elsewhere().cloned().map(Blocked::Elsewhere)
    }

    /// Whether the daemon file is read-only in the editor.
    pub(crate) fn read_only(&self) -> bool {
        self.read_only
    }

    /// Whether there are changes not yet saved to disk.
    pub(crate) fn dirty(&self) -> bool {
        self.dirty
    }

    /// How the file on disk compares with the buffer.
    pub(crate) fn disk(&self) -> Disk {
        self.disk
    }

    /// Why the file on disk cannot be loaded, if it cannot.
    pub(crate) fn disk_status(&self) -> Option<DocDiskStatus> {
        self.status
    }

    /// Whether the unsaved text was left by an earlier session rather than typed here.
    ///
    /// Nobody edits a document that is unsaved and unleased, so the daemon keeps it as a draft.
    pub(crate) fn restored(&self) -> bool {
        self.dirty && self.holder.is_none() && self.pending.is_empty()
    }

    /// Whether this view may save, revert, or overwrite: it is editable and nobody else edits.
    pub(crate) fn can_resolve(&self) -> bool {
        !self.read_only && self.elsewhere().is_none()
    }

    /// Where the last save stands.
    pub(crate) fn save_state(&self) -> &SaveState {
        &self.save
    }

    /// The newest notice, until the next edit.
    pub(crate) fn notice(&self) -> Option<&Notice> {
        self.notice.as_ref()
    }

    /// Whether every edit made here has reached the daemon, so its text is this view's.
    ///
    /// Language server requests wait for this: the daemon feeds its buffer to the
    /// server, and a position computed here must point into the same text.
    pub(crate) fn settled(&self) -> bool {
        self.pending.is_empty()
            && !self.wants.reload
            && !self.wants.resync
            && !matches!(
                self.flight,
                Some(Flight::Change | Flight::Reload | Flight::Resync | Flight::Revert)
            )
    }

    /// Queues changes made to the text.
    pub(crate) fn edited(&mut self, changes: Vec<Change>) {
        if changes.is_empty() {
            return;
        }
        self.pending.extend(changes);
        self.dirty = true;
        self.notice = None;
        if self.save != SaveState::Saving {
            self.save = SaveState::Idle;
        }
    }

    /// Asks for a save once the queued changes are sent.
    ///
    /// Does nothing when nothing is unsaved, unless the file is gone from disk:
    /// saving then makes it again.
    pub(crate) fn want_save(&mut self) {
        let wanted = self.dirty || self.disk == Disk::Deleted;
        if self.read_only || !wanted || self.save == SaveState::Saving {
            return;
        }
        self.wants.save = true;
        self.save = SaveState::Saving;
    }

    /// Asks to save the text over whatever the file on disk holds now.
    pub(crate) fn want_overwrite(&mut self) {
        if self.read_only {
            return;
        }
        self.wants.save = true;
        self.wants.overwrite = true;
        self.wants.revert = false;
        self.save = SaveState::Saving;
    }

    /// Asks to replace the buffer with the file on disk, dropping unsaved changes.
    pub(crate) fn want_revert(&mut self) {
        if self.read_only {
            return;
        }
        self.wants.revert = true;
        self.wants.save = false;
        self.wants.overwrite = false;
        if self.save == SaveState::Saving {
            self.save = SaveState::Idle;
        }
    }

    /// Asks to read the daemon's state again, after document events may have been missed.
    pub(crate) fn want_resync(&mut self) {
        self.wants.resync = true;
    }

    /// Asks to take the lease from another connection.
    pub(crate) fn take_over(&mut self) {
        if !self.read_only {
            self.wants.take_over = true;
        }
    }

    /// Returns the call to make now, or `None` while one is in flight or nothing is due.
    pub(crate) fn next(&mut self) -> Option<Request> {
        if self.flight.is_some() {
            return None;
        }
        let request = self.choose()?;
        self.flight = Some(match request {
            Request::Check => Flight::Check,
            Request::Lease => Flight::Lease,
            Request::Change { .. } => Flight::Change,
            Request::Save { .. } => Flight::Save,
            Request::Revert => Flight::Revert,
            Request::Reload => Flight::Reload,
            Request::Resync => Flight::Resync,
        });
        Some(request)
    }

    fn choose(&mut self) -> Option<Request> {
        if std::mem::take(&mut self.wants.reload) {
            return Some(Request::Reload);
        }
        if std::mem::take(&mut self.wants.resync) {
            return Some(Request::Resync);
        }
        if self.wants.take_over {
            return Some(Request::Lease);
        }
        if self.pending.is_empty() && !self.wants.save && !self.wants.revert {
            return None;
        }
        if self.leased() {
            return Some(self.leased_request());
        }
        if self.elsewhere().is_some() {
            self.pending.clear();
            self.wants.revert = false;
            self.wants.overwrite = false;
            self.give_up_save(SaveState::Elsewhere);
            return None;
        }
        Some(if self.checked {
            Request::Lease
        } else {
            Request::Check
        })
    }

    /// The call to make while holding the lease: revert, queued changes, then a save.
    fn leased_request(&mut self) -> Request {
        if std::mem::take(&mut self.wants.revert) {
            self.pending.clear();
            return Request::Revert;
        }
        if !self.pending.is_empty() {
            return Request::Change {
                version: self.version,
                changes: std::mem::take(&mut self.pending),
            };
        }
        self.wants.save = false;
        if std::mem::take(&mut self.wants.overwrite) {
            return Request::Save {
                base_hash: self.observed.clone(),
                expect_missing: self.observed.is_none(),
            };
        }
        // Without a hash the daemon checks the disk against the buffer's own save base.
        Request::Save {
            base_hash: None,
            expect_missing: self.disk == Disk::Deleted,
        }
    }

    fn give_up_save(&mut self, state: SaveState) {
        if std::mem::take(&mut self.wants.save) || self.save == SaveState::Saving {
            self.save = state;
        }
    }

    /// Takes the answer to the call in flight.
    ///
    /// Returns the daemon's text when the view must replace its own with it; the
    /// view then drops its undo history and any composition.
    pub(crate) fn answer(&mut self, answer: Answer) -> Option<String> {
        let flight = self.flight.take()?;
        match answer {
            Answer::Opened(opened) => self.opened(flight, *opened),
            Answer::Leased(leased) => self.leased_answer(leased),
            Answer::Changed(version) => {
                self.version = version;
                None
            }
            Answer::Saved(hash) => {
                self.observed = Some(hash);
                self.disk = Disk::InSync;
                self.dirty = !self.pending.is_empty();
                self.save = SaveState::Saved;
                None
            }
            Answer::Reverted { version, text } => {
                self.disk = Disk::InSync;
                self.status = None;
                self.save = SaveState::Idle;
                self.notice = None;
                Some(self.replace(version, false, text))
            }
            Answer::Failed(failure) => {
                self.failed(flight, failure);
                None
            }
        }
    }

    fn opened(&mut self, flight: Flight, opened: DocOpenResult) -> Option<String> {
        self.disk = disk_of(&opened);
        self.status = opened.disk_status;
        self.holder = opened.lease;
        self.you = opened.you;
        self.read_only = opened.read_only;
        self.observed = opened.disk_hash;
        if flight == Flight::Reload {
            self.broken = None;
            return Some(self.replace(opened.version, opened.dirty, opened.text));
        }
        if flight == Flight::Resync {
            return self.resynced(opened.version, opened.dirty, opened.text);
        }
        if self.elsewhere().is_some() || self.read_only {
            self.give_up_save(SaveState::Elsewhere);
            self.notice = Some(Notice::LeaseLost);
            return Some(self.replace(opened.version, opened.dirty, opened.text));
        }
        if opened.version != self.version {
            self.give_up_save(SaveState::Idle);
            self.notice = Some(Notice::Reloaded);
            return Some(self.replace(opened.version, opened.dirty, opened.text));
        }
        self.checked = true;
        None
    }

    /// Keeps the text when the daemon is at the version the view has, else takes the daemon's.
    fn resynced(&mut self, version: i64, dirty: bool, text: String) -> Option<String> {
        if version == self.version {
            self.dirty = dirty || !self.pending.is_empty();
            return None;
        }
        if !self.pending.is_empty() {
            self.give_up_save(SaveState::Idle);
            self.notice = Some(Notice::Reloaded);
        }
        Some(self.replace(version, dirty, text))
    }

    fn leased_answer(&mut self, leased: DocLeaseResult) -> Option<String> {
        self.wants.take_over = false;
        self.checked = false;
        self.holder = Some(leased.you.clone());
        self.you = leased.you;
        if leased.version == self.version {
            return None;
        }
        if !self.pending.is_empty() {
            self.notice = Some(Notice::Reloaded);
        }
        let dirty = self.dirty;
        Some(self.replace(leased.version, dirty, leased.text))
    }

    /// Starts over from the daemon's `text` at `version`, dropping unsent changes.
    fn replace(&mut self, version: i64, dirty: bool, text: String) -> String {
        self.version = version;
        self.dirty = dirty;
        self.pending.clear();
        self.checked = false;
        text
    }

    fn failed(&mut self, flight: Flight, failure: Failure) {
        let code = failure.code.as_deref();
        match flight {
            Flight::Save => {
                self.save_failed(failure);
                return;
            }
            Flight::Reload => {
                self.broken = Some(failure.text);
                return;
            }
            // Catching up is retried on the next event or reconnect.
            Flight::Resync => return,
            Flight::Revert => {
                // The buffer is unchanged; reading the daemon again shows why it refused.
                self.notice = Some(Notice::RevertFailed(failure.text));
                self.wants.resync = true;
                return;
            }
            Flight::Lease if code == Some(FS_TOO_LARGE) => self.read_only = true,
            Flight::Check | Flight::Lease | Flight::Change => {}
        }
        // The text holds changes the daemon does not have; start over from its copy.
        self.wants.take_over = false;
        self.wants.reload = true;
        self.pending.clear();
        self.give_up_save(SaveState::Failed(failure.text.clone()));
        self.notice = Some(match code {
            Some(DOC_NOT_LEASED) => Notice::LeaseLost,
            Some(DOC_VERSION_MISMATCH) => Notice::Reloaded,
            _ => Notice::Rejected(failure.text),
        });
    }

    fn save_failed(&mut self, failure: Failure) {
        let code = failure.code.as_deref();
        self.save = match code {
            Some(FS_CONFLICT) => {
                // The daemon reports what is on disk now; overwriting expects exactly that.
                self.disk = if failure.disk_hash.is_some() {
                    Disk::Changed
                } else {
                    Disk::Deleted
                };
                self.observed = failure.disk_hash;
                SaveState::Conflict
            }
            Some(DOC_NOT_LEASED) => {
                self.wants.reload = true;
                SaveState::Elsewhere
            }
            _ => SaveState::Failed(failure.text),
        };
    }
}

/// The disk state a `doc.open` result reports.
fn disk_of(opened: &DocOpenResult) -> Disk {
    if opened.disk_hash.is_none() && opened.disk_status.is_none() {
        Disk::Deleted
    } else if opened.disk_changed {
        Disk::Changed
    } else {
        Disk::InSync
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::text::{Position, Range};

    use super::*;

    fn holder(conn: &str, device: &str) -> Holder {
        Holder {
            conn: conn.to_owned(),
            device: device.to_owned(),
        }
    }

    fn opened(version: i64, lease: Option<Holder>, text: &str) -> DocOpenResult {
        DocOpenResult {
            path: "/r/a.rs".to_owned(),
            version,
            text: text.to_owned(),
            disk_hash: Some("h".to_owned()),
            disk_changed: false,
            disk_status: None,
            dirty: false,
            lease,
            you: holder("1", "local"),
            read_only: false,
        }
    }

    fn leased(version: i64, text: &str) -> Answer {
        Answer::Leased(DocLeaseResult {
            version,
            text: text.to_owned(),
            you: holder("1", "local"),
        })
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

    fn failure(code: &str) -> Answer {
        Answer::Failed(Failure {
            code: Some(code.to_owned()),
            text: code.to_owned(),
            disk_hash: Some("h".to_owned()),
        })
    }

    #[test]
    fn the_first_edit_checks_then_leases_then_sends_in_order() {
        let mut sync = Sync::new(&opened(1, None, ""));
        assert_eq!(sync.next(), None);
        sync.edited(typed("a"));
        assert!(sync.dirty());
        assert_eq!(sync.next(), Some(Request::Check));
        // Only one call is in flight; later edits wait and go together.
        sync.edited(typed("b"));
        assert_eq!(sync.next(), None);
        let free = Answer::Opened(Box::new(opened(1, None, "")));
        assert_eq!(sync.answer(free), None);
        assert_eq!(sync.next(), Some(Request::Lease));
        assert_eq!(sync.answer(leased(1, "")), None);
        let mut both = typed("a");
        both.extend(typed("b"));
        assert_eq!(
            sync.next(),
            Some(Request::Change {
                version: 1,
                changes: both
            })
        );
        sync.edited(typed("c"));
        assert_eq!(sync.answer(Answer::Changed(2)), None);
        // Holding the lease, the next edit goes straight out on the new version.
        assert_eq!(
            sync.next(),
            Some(Request::Change {
                version: 2,
                changes: typed("c")
            })
        );
    }

    #[test]
    fn 언어_서버_요청은_편집이_데몬에_닿은_뒤에_보낸다() {
        let mut sync = Sync::new(&opened(1, Some(holder("1", "local")), ""));
        assert!(sync.settled());
        sync.edited(typed("a"));
        assert!(!sync.settled());
        assert!(matches!(sync.next(), Some(Request::Change { .. })));
        // The change is on its way, not yet in the daemon's buffer.
        assert!(!sync.settled());
        assert_eq!(sync.answer(Answer::Changed(2)), None);
        assert!(sync.settled());
        // A save in flight leaves the text alone.
        sync.want_save();
        assert!(matches!(sync.next(), Some(Request::Save { .. })));
        assert!(sync.settled());
        sync.want_resync();
        assert!(!sync.settled());
    }

    #[test]
    fn another_device_blocks_editing_until_taken_over() {
        let phone = holder("7", "phone-1");
        let mut sync = Sync::new(&opened(3, Some(phone.clone()), "old"));
        assert_eq!(sync.blocked(), Some(Blocked::Elsewhere(phone)));
        sync.take_over();
        assert_eq!(sync.next(), Some(Request::Lease));
        // The other device edited meanwhile; its text replaces ours.
        assert_eq!(sync.answer(leased(5, "new")).as_deref(), Some("new"));
        assert_eq!(sync.blocked(), None);
        assert_eq!(sync.notice(), None);
        sync.edited(typed("x"));
        assert_eq!(
            sync.next(),
            Some(Request::Change {
                version: 5,
                changes: typed("x")
            })
        );
    }

    #[test]
    fn a_lease_taken_since_opening_is_not_taken_silently() {
        let mut sync = Sync::new(&opened(1, None, "base"));
        sync.edited(typed("x"));
        assert_eq!(sync.next(), Some(Request::Check));
        let taken = opened(2, Some(holder("9", "laptop")), "theirs");
        let text = sync.answer(Answer::Opened(Box::new(taken)));
        assert_eq!(text.as_deref(), Some("theirs"));
        assert_eq!(sync.notice(), Some(&Notice::LeaseLost));
        assert!(matches!(sync.blocked(), Some(Blocked::Elsewhere(_))));
        assert_eq!(sync.next(), None);
    }

    #[test]
    fn a_stale_version_reloads_and_tells_the_user() {
        let mut sync = Sync::new(&opened(1, Some(holder("1", "local")), "a"));
        sync.edited(typed("x"));
        assert!(matches!(
            sync.next(),
            Some(Request::Change { version: 1, .. })
        ));
        assert_eq!(sync.answer(failure(DOC_VERSION_MISMATCH)), None);
        assert_eq!(sync.notice(), Some(&Notice::Reloaded));
        assert_eq!(sync.blocked(), Some(Blocked::Busy));
        assert_eq!(sync.next(), Some(Request::Reload));
        let fresh = opened(4, Some(holder("1", "local")), "fresh");
        assert_eq!(
            sync.answer(Answer::Opened(Box::new(fresh))).as_deref(),
            Some("fresh")
        );
        assert_eq!(sync.blocked(), None);
        sync.edited(typed("y"));
        assert!(matches!(
            sync.next(),
            Some(Request::Change { version: 4, .. })
        ));
    }

    #[test]
    fn a_lost_lease_reloads_and_shows_the_holder() {
        let mut sync = Sync::new(&opened(1, Some(holder("1", "local")), "a"));
        sync.edited(typed("x"));
        let _change = sync.next();
        let _none = sync.answer(failure(DOC_NOT_LEASED));
        assert_eq!(sync.notice(), Some(&Notice::LeaseLost));
        assert_eq!(sync.next(), Some(Request::Reload));
        let theirs = opened(2, Some(holder("8", "phone")), "b");
        let _text = sync.answer(Answer::Opened(Box::new(theirs)));
        assert!(matches!(sync.blocked(), Some(Blocked::Elsewhere(_))));
    }

    #[test]
    fn save_waits_for_queued_changes() {
        let mut sync = Sync::new(&opened(1, Some(holder("1", "local")), "a"));
        // Nothing unsaved: saving does nothing.
        sync.want_save();
        assert_eq!(sync.next(), None);
        sync.edited(typed("x"));
        sync.want_save();
        assert_eq!(sync.save_state(), &SaveState::Saving);
        assert!(matches!(sync.next(), Some(Request::Change { .. })));
        let _none = sync.answer(Answer::Changed(2));
        // The daemon compares the disk with the buffer's own save base.
        assert_eq!(
            sync.next(),
            Some(Request::Save {
                base_hash: None,
                expect_missing: false
            })
        );
        let _none = sync.answer(Answer::Saved("h2".to_owned()));
        assert!(!sync.dirty());
        assert_eq!(sync.save_state(), &SaveState::Saved);
        // A conflict is reported and keeps the changes unsaved.
        sync.edited(typed("y"));
        assert_eq!(sync.save_state(), &SaveState::Idle);
        sync.want_save();
        let _change = sync.next();
        let _none = sync.answer(Answer::Changed(3));
        assert!(matches!(sync.next(), Some(Request::Save { .. })));
        let _none = sync.answer(failure(FS_CONFLICT));
        assert_eq!(sync.save_state(), &SaveState::Conflict);
        assert!(sync.dirty());
    }

    #[test]
    fn read_only_files_take_no_edits() {
        let mut file = opened(1, None, "a");
        file.read_only = true;
        let mut sync = Sync::new(&file);
        assert_eq!(sync.blocked(), Some(Blocked::ReadOnly));
        sync.take_over();
        sync.want_save();
        assert_eq!(sync.next(), None);
    }

    #[test]
    fn a_failed_reload_stops_editing() {
        let mut sync = Sync::new(&opened(1, Some(holder("1", "local")), "a"));
        sync.edited(typed("x"));
        let _change = sync.next();
        let _none = sync.answer(failure("boom"));
        assert_eq!(sync.notice(), Some(&Notice::Rejected("boom".to_owned())));
        assert_eq!(sync.next(), Some(Request::Reload));
        let _none = sync.answer(failure("gone"));
        assert_eq!(sync.blocked(), Some(Blocked::Broken("gone".to_owned())));
    }
}
