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

use krill_protocol::editor::{DocLeaseResult, DocOpenResult, Holder};
use krill_protocol::errors::{DOC_NOT_LEASED, DOC_VERSION_MISMATCH, FS_CONFLICT, FS_TOO_LARGE};
use krill_protocol::text::Change;

/// The next daemon call to make.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Request {
    /// `doc.open`, to see who holds the lease before taking it.
    Check,
    /// `doc.lease`.
    Lease,
    /// `doc.change` of `changes` made on `version`.
    Change { version: i64, changes: Vec<Change> },
    /// `doc.save`, expecting the file on disk to have `base_hash`.
    Save { base_hash: Option<String> },
    /// `doc.open`, to start over from the daemon's text after a rejected call.
    Reload,
}

/// A failed call: the daemon's error code, if any, and words for the user.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Failure {
    pub(crate) code: Option<String>,
    pub(crate) text: String,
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
    Reload,
}

/// Calls waiting to be made.
#[derive(Clone, Copy, Debug, Default)]
struct Wants {
    save: bool,
    take_over: bool,
    reload: bool,
}

/// Lease, version, and queued changes of one document on one connection.
#[derive(Debug)]
pub(crate) struct Sync {
    you: Holder,
    holder: Option<Holder>,
    /// Daemon version the sent changes apply to.
    version: i64,
    /// Hash of the file on disk the buffer was loaded from or last saved as.
    disk_hash: Option<String>,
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
            disk_hash: opened.disk_hash.clone(),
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

    /// Where the last save stands.
    pub(crate) fn save_state(&self) -> &SaveState {
        &self.save
    }

    /// The newest notice, until the next edit.
    pub(crate) fn notice(&self) -> Option<&Notice> {
        self.notice.as_ref()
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

    /// Asks for a save once the queued changes are sent; does nothing when nothing is unsaved.
    pub(crate) fn want_save(&mut self) {
        if self.read_only || !self.dirty || self.save == SaveState::Saving {
            return;
        }
        self.wants.save = true;
        self.save = SaveState::Saving;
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
            Request::Reload => Flight::Reload,
        });
        Some(request)
    }

    fn choose(&mut self) -> Option<Request> {
        if std::mem::take(&mut self.wants.reload) {
            return Some(Request::Reload);
        }
        if self.wants.take_over {
            return Some(Request::Lease);
        }
        if self.pending.is_empty() && !self.wants.save {
            return None;
        }
        if self.leased() {
            if !self.pending.is_empty() {
                return Some(Request::Change {
                    version: self.version,
                    changes: std::mem::take(&mut self.pending),
                });
            }
            self.wants.save = false;
            return Some(Request::Save {
                base_hash: self.disk_hash.clone(),
            });
        }
        if self.elsewhere().is_some() {
            self.pending.clear();
            self.give_up_save(SaveState::Elsewhere);
            return None;
        }
        Some(if self.checked {
            Request::Lease
        } else {
            Request::Check
        })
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
                self.disk_hash = Some(hash);
                self.dirty = !self.pending.is_empty();
                self.save = SaveState::Saved;
                None
            }
            Answer::Failed(failure) => {
                self.failed(flight, failure);
                None
            }
        }
    }

    fn opened(&mut self, flight: Flight, opened: DocOpenResult) -> Option<String> {
        self.holder = opened.lease;
        self.you = opened.you;
        self.read_only = opened.read_only;
        self.disk_hash = opened.disk_hash;
        if flight == Flight::Reload {
            self.broken = None;
            return Some(self.replace(opened.version, opened.dirty, opened.text));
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
                self.save = match code {
                    Some(FS_CONFLICT) => SaveState::Conflict,
                    Some(DOC_NOT_LEASED) => SaveState::Elsewhere,
                    _ => SaveState::Failed(failure.text),
                };
                if code == Some(DOC_NOT_LEASED) {
                    self.wants.reload = true;
                }
                return;
            }
            Flight::Reload => {
                self.broken = Some(failure.text);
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
        assert_eq!(
            sync.next(),
            Some(Request::Save {
                base_hash: Some("h".to_owned())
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
        // The next save expects the hash the last one wrote.
        assert_eq!(
            sync.next(),
            Some(Request::Save {
                base_hash: Some("h2".to_owned())
            })
        );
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
