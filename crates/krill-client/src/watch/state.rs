//! I/O-free connection state machine for one machine's event stream.

use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use krill_protocol::api::{AgentState, TermId, TermInfo, TermSize, TermState};
use serde_json::Value;

/// Number of dirty terminals at which a full refresh replaces the set.
const DIRTY_LIMIT: usize = 4096;
const MOBILE_RETRY_SECONDS: [u64; 5] = [1, 2, 5, 15, 30];

/// Delay between a failed or lost connection and the next attempt.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RetryPolicy {
    /// Always wait the given duration.
    Fixed(Duration),
    /// Retry promptly after a drop and back off to at most one minute.
    Mobile,
}

/// Whether term refreshes may proceed.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
enum RefreshGate {
    /// Dirty terminals may be taken.
    #[default]
    Open,
    /// A refresh failed; wait for a terminal event or request before retrying.
    Stalled,
}

/// Where the connection is in its life cycle.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum Phase {
    /// No snapshot has arrived yet.
    #[default]
    Connecting,
    /// The state mirrors the daemon.
    Live,
    /// The connection dropped and is being re-established.
    Reconnecting,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
enum ConnectionProgress {
    #[default]
    Connecting,
    Live,
    BackingOff,
    Reconnecting,
}

impl ConnectionProgress {
    fn phase(self) -> Phase {
        match self {
            Self::Connecting => Phase::Connecting,
            Self::Live => Phase::Live,
            Self::BackingOff | Self::Reconnecting => Phase::Reconnecting,
        }
    }
}

/// A terminal with the time its status last changed.
#[derive(Clone, Debug, PartialEq)]
pub struct TrackedTerm {
    /// Registry entry as last observed.
    pub info: TermInfo,
    /// Client clock (milliseconds) when `info.status` last changed, if observed.
    pub status_changed_at_ms: Option<i64>,
}

/// A copy of the observable state.
#[derive(Clone, Debug, PartialEq)]
pub struct WatchSnapshot {
    /// Incremented once per connection.
    pub generation: u64,
    /// Current life-cycle phase.
    pub phase: Phase,
    /// The connection is lost and its next attempt is still delayed.
    pub waiting_to_retry: bool,
    /// Terminals in identifier order.
    pub terms: Vec<TrackedTerm>,
    /// Revision of the accepted layout, or zero.
    pub layout_rev: u64,
    /// The accepted layout as received, if any.
    pub layout_json: Option<String>,
    /// Most recent recoverable error.
    pub last_error: Option<String>,
}

/// Terminals to re-read with one `ls` call.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TermBatch {
    /// Whether every terminal must be refreshed.
    pub all: bool,
    /// Terminals to refresh when `all` is false.
    pub ids: BTreeSet<TermId>,
    /// Snapshot epoch the batch was taken in.
    pub epoch: u64,
}

/// Result of feeding one event line to the state.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LineOutcome {
    /// The line was handled.
    Applied {
        /// Whether the observable state changed.
        changed: bool,
        /// Whether this was the first snapshot after a reconnect.
        reconnected: bool,
    },
    /// The stream is unusable; call [`WatchState::lost`].
    Lost(String),
}

/// Mirrors terminals and layout from an event stream without doing I/O.
#[derive(Debug, Default)]
pub struct WatchState {
    generation: u64,
    epoch: u64,
    progress: ConnectionProgress,
    retry_step: usize,
    terms: BTreeMap<TermId, TrackedTerm>,
    dirty: BTreeSet<TermId>,
    refresh_all: bool,
    gate: RefreshGate,
    layout_dirty: bool,
    layout_rev: u64,
    layout_json: Option<String>,
    waiting_for_snapshot: bool,
    last_error: Option<String>,
}

impl WatchState {
    /// Creates a state that has not connected yet.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Starts a new connection and waits for its snapshot.
    pub fn connected(&mut self) {
        self.generation += 1;
        self.epoch += 1;
        self.waiting_for_snapshot = true;
        let _ = self.begin_retry();
    }

    /// Applies one event line received at `now_ms`.
    pub fn line(&mut self, line: &str, now_ms: i64) -> LineOutcome {
        match self.handle(line, now_ms) {
            Ok((changed, reconnected)) => LineOutcome::Applied {
                changed,
                reconnected,
            },
            Err(error) if self.waiting_for_snapshot => LineOutcome::Lost(error),
            Err(error) => {
                self.last_error = Some(error);
                LineOutcome::Applied {
                    changed: false,
                    reconnected: false,
                }
            }
        }
    }

    /// Marks one terminal for the next `ls` refresh and reopens a stalled refresh.
    ///
    /// Does nothing while a snapshot is awaited, since the snapshot replaces
    /// every terminal.
    pub fn request_term(&mut self, id: TermId) {
        if !self.waiting_for_snapshot {
            self.mark_dirty([id]);
        }
    }

    /// Returns whether events are ignored until the next snapshot.
    #[must_use]
    pub fn awaiting_snapshot(&self) -> bool {
        self.waiting_for_snapshot
    }

    /// Takes the terminals that need an `ls` refresh, if any.
    ///
    /// Returns `None` after a failed refresh until a terminal event, a
    /// [`request_term`](Self::request_term) call or a snapshot reopens it.
    pub fn take_term_batch(&mut self) -> Option<TermBatch> {
        if self.progress != ConnectionProgress::Live
            || self.gate == RefreshGate::Stalled
            || (!self.refresh_all && self.dirty.is_empty())
        {
            return None;
        }
        let batch = TermBatch {
            all: self.refresh_all,
            ids: std::mem::take(&mut self.dirty),
            epoch: self.epoch,
        };
        self.refresh_all = false;
        Some(batch)
    }

    /// Applies the outcome of an `ls` call; returns whether state changed.
    ///
    /// Ignores a batch taken before the latest snapshot or disconnect.
    pub fn apply_ls(
        &mut self,
        batch: TermBatch,
        result: Result<Vec<TermInfo>, String>,
        now_ms: i64,
    ) -> bool {
        if batch.epoch != self.epoch {
            return false;
        }
        match result {
            Ok(entries) => {
                self.merge_ls(&batch, entries, now_ms);
                true
            }
            Err(error) => {
                self.last_error = Some(error);
                self.refresh_all |= batch.all;
                if self.refresh_all {
                    self.dirty.clear();
                } else {
                    self.mark_dirty(batch.ids);
                }
                self.gate = RefreshGate::Stalled;
                false
            }
        }
    }

    /// Returns whether the layout should be fetched, clearing the request.
    pub fn take_layout_refresh(&mut self) -> bool {
        self.progress == ConnectionProgress::Live && std::mem::take(&mut self.layout_dirty)
    }

    /// Accepts a fetched layout unless its `rev` is older than the current one.
    ///
    /// Returns whether the observable state changed. A failed fetch (`Err`),
    /// or JSON that does not parse or lacks an unsigned `rev`, records
    /// `last_error`, leaves the layout untouched and returns `true`. A layout
    /// with an older `rev` is ignored and returns `false`.
    pub fn apply_layout(&mut self, result: Result<String, String>) -> bool {
        let json = match result {
            Ok(json) => json,
            Err(message) => {
                self.last_error = Some(message);
                return true;
            }
        };
        let rev = match serde_json::from_str::<Value>(&json) {
            Ok(value) => value.get("rev").and_then(Value::as_u64),
            Err(error) => {
                self.last_error = Some(format!("invalid layout: {error}"));
                return true;
            }
        };
        let Some(rev) = rev else {
            self.last_error = Some("invalid layout: missing numeric rev".to_owned());
            return true;
        };
        if rev < self.layout_rev {
            return false;
        }
        self.layout_rev = rev;
        self.layout_json = Some(json);
        true
    }

    /// Records a lost connection and drops pending refresh work.
    pub fn lost(&mut self, error: Option<String>) {
        self.epoch += 1;
        self.dirty.clear();
        self.refresh_all = false;
        self.gate = RefreshGate::Open;
        self.layout_dirty = false;
        self.last_error = error;
        self.progress = ConnectionProgress::BackingOff;
    }

    pub(super) fn next_retry_delay(&mut self, policy: RetryPolicy) -> Duration {
        match policy {
            RetryPolicy::Fixed(delay) => delay,
            RetryPolicy::Mobile => {
                if let Some(&seconds) = MOBILE_RETRY_SECONDS.get(self.retry_step) {
                    self.retry_step += 1;
                    Duration::from_secs(seconds)
                } else {
                    Duration::from_mins(1)
                }
            }
        }
    }

    pub(super) fn reset_retry(&mut self) {
        self.retry_step = 0;
    }

    pub(super) fn begin_retry(&mut self) -> bool {
        if self.progress != ConnectionProgress::BackingOff {
            return false;
        }
        self.progress = ConnectionProgress::Reconnecting;
        true
    }

    /// Copies the observable state.
    #[must_use]
    pub fn snapshot(&self) -> WatchSnapshot {
        WatchSnapshot {
            generation: self.generation,
            phase: self.progress.phase(),
            waiting_to_retry: self.progress == ConnectionProgress::BackingOff,
            terms: self.terms.values().cloned().collect(),
            layout_rev: self.layout_rev,
            layout_json: self.layout_json.clone(),
            last_error: self.last_error.clone(),
        }
    }

    fn handle(&mut self, line: &str, now_ms: i64) -> Result<(bool, bool), String> {
        let value: Value = serde_json::from_str(line).map_err(|error| error.to_string())?;
        match value.get("type").and_then(Value::as_str) {
            Some("snapshot") => self.handle_snapshot(&value, now_ms),
            Some("missed") => {
                self.waiting_for_snapshot = true;
                Ok((false, false))
            }
            _ if self.waiting_for_snapshot => Ok((false, false)),
            Some("created" | "status" | "size" | "exited" | "agent") => {
                self.handle_term_event(&value, now_ms).map(|c| (c, false))
            }
            Some("layout") => {
                let rev = value.get("rev").and_then(Value::as_u64);
                if rev.is_none_or(|rev| rev > self.layout_rev) {
                    self.layout_dirty = true;
                }
                Ok((false, false))
            }
            _ => Ok((false, false)),
        }
    }

    fn handle_snapshot(&mut self, value: &Value, now_ms: i64) -> Result<(bool, bool), String> {
        let terms: Vec<TermInfo> =
            serde_json::from_value(value.get("terms").cloned().unwrap_or(Value::Null))
                .map_err(|error| error.to_string())?;
        let reconnected = self.progress.phase() == Phase::Reconnecting;
        self.epoch += 1;
        self.dirty.clear();
        self.refresh_all = false;
        self.gate = RefreshGate::Open;
        let fresh: BTreeMap<TermId, TrackedTerm> = terms
            .into_iter()
            .map(|info| (info.id, self.timestamp(info, false, now_ms)))
            .collect();
        self.terms = fresh;
        self.progress = ConnectionProgress::Live;
        self.reset_retry();
        self.waiting_for_snapshot = false;
        self.last_error = None;
        self.layout_dirty = true;
        Ok((true, reconnected))
    }

    fn handle_term_event(&mut self, value: &Value, now_ms: i64) -> Result<bool, String> {
        let Some(id) = value
            .get("id")
            .and_then(Value::as_u64)
            .and_then(|id| TermId::try_from(id).ok())
        else {
            return Ok(false);
        };
        let mut changed = false;
        if value.get("type").and_then(Value::as_str) == Some("status")
            && let Some(seq) = value.get("seq").and_then(Value::as_u64)
        {
            let status: Option<AgentState> =
                serde_json::from_value(value.get("status").cloned().unwrap_or(Value::Null))
                    .map_err(|error| error.to_string())?;
            changed = self.apply_status(id, status, seq, now_ms);
        }
        self.mark_dirty([id]);
        Ok(changed)
    }

    fn apply_status(
        &mut self,
        id: TermId,
        status: Option<AgentState>,
        seq: u64,
        now_ms: i64,
    ) -> bool {
        let old = self.terms.remove(&id).unwrap_or_else(|| placeholder(id));
        let applied = seq >= old.info.status_seq;
        let entry = if applied {
            let changed_at = if old.info.status == status {
                old.status_changed_at_ms
            } else {
                Some(now_ms)
            };
            let mut info = old.info;
            info.status = status;
            info.status_seq = seq;
            TrackedTerm {
                info,
                status_changed_at_ms: changed_at,
            }
        } else {
            old
        };
        drop(self.terms.insert(id, entry));
        applied
    }

    fn mark_dirty(&mut self, ids: impl IntoIterator<Item = TermId>) {
        self.gate = RefreshGate::Open;
        if self.refresh_all {
            return;
        }
        self.dirty.extend(ids);
        if self.dirty.len() >= DIRTY_LIMIT {
            self.refresh_all = true;
            self.dirty.clear();
        }
    }

    fn merge_ls(&mut self, batch: &TermBatch, entries: Vec<TermInfo>, now_ms: i64) {
        let mut fresh: BTreeMap<TermId, TermInfo> = entries
            .into_iter()
            .filter(|info| batch.all || batch.ids.contains(&info.id))
            .map(|info| (info.id, info))
            .collect();
        let updated: BTreeSet<TermId> = if batch.all {
            self.terms
                .keys()
                .copied()
                .chain(fresh.keys().copied())
                .collect()
        } else {
            batch.ids.clone()
        };
        for id in updated {
            let fresh_info = fresh.remove(&id);
            self.merge_one(id, fresh_info, now_ms);
        }
    }

    fn merge_one(&mut self, id: TermId, fresh: Option<TermInfo>, now_ms: i64) {
        let changed_during_read = self.refresh_all || self.dirty.contains(&id);
        let old = self.terms.get(&id).cloned();
        let Some(info) = fresh else {
            if !changed_during_read {
                drop(self.terms.remove(&id));
            }
            return;
        };
        let tracked = match old {
            Some(old)
                if info.status_seq < old.info.status_seq
                    || (changed_during_read && info.status_seq == old.info.status_seq) =>
            {
                let mut kept = info;
                kept.status = old.info.status;
                kept.status_seq = old.info.status_seq;
                TrackedTerm {
                    info: kept,
                    status_changed_at_ms: old.status_changed_at_ms,
                }
            }
            _ => self.timestamp(info, true, now_ms),
        };
        drop(self.terms.insert(id, tracked));
    }

    /// Carries the status-change time over when the status is unchanged.
    fn timestamp(&self, info: TermInfo, observing_event: bool, now_ms: i64) -> TrackedTerm {
        let at = match self.terms.get(&info.id) {
            None => (observing_event && info.status.is_some()).then_some(now_ms),
            Some(old) if old.info.status == info.status => old.status_changed_at_ms,
            Some(_) => Some(now_ms),
        };
        TrackedTerm {
            info,
            status_changed_at_ms: at,
        }
    }
}

/// A terminal known only from an event, before `ls` fills in details.
fn placeholder(id: TermId) -> TrackedTerm {
    TrackedTerm {
        info: TermInfo {
            id,
            pid: 0,
            label: None,
            agent: None,
            session: None,
            prompt: None,
            cwd: None,
            worktree: None,
            cols: 80,
            rows: 24,
            size: TermSize::default(),
            state: TermState::Running,
            exit_code: None,
            exit_signal: None,
            status: None,
            status_seq: 0,
            holder_pid: 0,
            holder_build: String::new(),
        },
        status_changed_at_ms: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mobile_backoff_is_capped_and_resets_on_snapshot() {
        let mut state = WatchState::new();
        for delay in [1, 2, 5, 15, 30, 60, 60] {
            state.lost(None);
            assert!(state.snapshot().waiting_to_retry);
            assert_eq!(
                state.next_retry_delay(RetryPolicy::Mobile),
                Duration::from_secs(delay)
            );
            assert!(state.begin_retry());
            assert!(!state.snapshot().waiting_to_retry);
        }
        state.connected();
        feed(&mut state, &snapshot_line(&[]), 0);
        assert_eq!(state.snapshot().phase, Phase::Live);
        state.lost(None);
        assert_eq!(
            state.next_retry_delay(RetryPolicy::Mobile),
            Duration::from_secs(1)
        );
    }
    use serde_json::json;

    fn term(id: u32, status: &str, seq: u64) -> TermInfo {
        serde_json::from_value(json!({
            "id": id, "pid": 1, "label": null, "cols": 80, "rows": 24,
            "state": "running", "exit_code": null, "exit_signal": null,
            "status": status, "status_seq": seq, "holder_pid": 1, "holder_build": "b"
        }))
        .unwrap()
    }

    fn feed(state: &mut WatchState, line: &str, now_ms: i64) {
        drop(state.line(line, now_ms));
    }

    fn snapshot_line(terms: &[TermInfo]) -> String {
        json!({"type": "snapshot", "terms": terms}).to_string()
    }

    fn live(terms: &[TermInfo]) -> WatchState {
        let mut state = WatchState::new();
        state.connected();
        feed(&mut state, &snapshot_line(terms), 0);
        state
    }

    fn status_line(id: u32, status: &str, seq: u64) -> String {
        json!({"type": "status", "id": id, "status": status, "seq": seq}).to_string()
    }

    fn status_of(state: &WatchState, id: u32) -> TrackedTerm {
        state
            .snapshot()
            .terms
            .into_iter()
            .find(|t| t.info.id == id)
            .unwrap()
    }

    #[test]
    fn malformed_initial_snapshot_is_lost() {
        let mut state = WatchState::new();
        state.connected();
        let out = state.line(r#"{"type":"snapshot","terms":[{"state":"running"}]}"#, 0);
        assert!(matches!(out, LineOutcome::Lost(_)));
        state.lost(Some("bad".into()));
        assert_eq!(state.snapshot().phase, Phase::Reconnecting);
    }

    #[test]
    fn snapshot_goes_live_and_requests_layout() {
        let mut state = live(&[term(1, "idle", 0), term(2, "working", 0)]);
        let snap = state.snapshot();
        assert_eq!(snap.phase, Phase::Live);
        let ids: Vec<u32> = snap.terms.iter().map(|t| t.info.id).collect();
        assert_eq!(ids, [1, 2]);
        assert!(state.take_layout_refresh());
        assert!(state.take_term_batch().is_none());
    }

    #[test]
    fn status_applies_when_seq_not_older() {
        let mut state = live(&[term(1, "idle", 0)]);
        feed(&mut state, &status_line(1, "blocked", 2), 50);
        let t = status_of(&state, 1);
        assert_eq!(t.info.status, Some(AgentState::Blocked));
        assert_eq!(t.info.status_seq, 2);
        assert_eq!(t.status_changed_at_ms, Some(50));
        feed(&mut state, &status_line(1, "working", 1), 60);
        assert_eq!(status_of(&state, 1).info.status, Some(AgentState::Blocked));
    }

    #[test]
    fn term_events_coalesce_into_one_batch() {
        let mut state = live(&[term(1, "idle", 0)]);
        for _ in 0..100 {
            feed(
                &mut state,
                r#"{"type":"size","id":1,"size":{"mode":"desktop"},"cols":80,"rows":24}"#,
                1,
            );
        }
        feed(&mut state, r#"{"type":"created","id":2}"#, 1);
        let batch = state.take_term_batch().unwrap();
        assert_eq!(batch.ids, BTreeSet::from([1, 2]));
        assert!(!batch.all);
        assert!(state.take_term_batch().is_none());
    }

    #[test]
    fn status_during_read_wins_over_equal_seq_ls() {
        let mut state = live(&[term(1, "idle", 3)]);
        feed(&mut state, r#"{"type":"created","id":1}"#, 1);
        let batch = state.take_term_batch().unwrap();
        feed(&mut state, &status_line(1, "blocked", 4), 2);
        assert!(state.apply_ls(batch, Ok(vec![term(1, "done", 4)]), 3));
        let t = status_of(&state, 1);
        assert_eq!(t.info.status, Some(AgentState::Blocked));
        assert_eq!(t.info.status_seq, 4);
        assert_eq!(state.take_term_batch().unwrap().ids, BTreeSet::from([1]));
    }

    #[test]
    fn failed_ls_restores_batch_and_waits_for_input() {
        let mut state = live(&[term(1, "idle", 0)]);
        feed(&mut state, r#"{"type":"created","id":1}"#, 1);
        let batch = state.take_term_batch().unwrap();
        assert!(!state.apply_ls(batch, Err("timeout".into()), 2));
        let snap = state.snapshot();
        assert_eq!(snap.last_error.as_deref(), Some("timeout"));
        assert_eq!(snap.phase, Phase::Live);
        assert!(state.take_term_batch().is_none());
        feed(&mut state, r#"{"type":"inbox","id":1}"#, 3);
        feed(&mut state, r#"{"type":"doc","path":"a.rs"}"#, 3);
        assert!(state.take_term_batch().is_none());
        feed(
            &mut state,
            r#"{"type":"size","id":3,"size":{"mode":"desktop"},"cols":80,"rows":24}"#,
            3,
        );
        assert_eq!(state.take_term_batch().unwrap().ids, BTreeSet::from([1, 3]));
    }

    #[test]
    fn request_term_marks_dirty_and_reopens_gate() {
        let mut state = live(&[term(1, "idle", 0)]);
        feed(&mut state, r#"{"type":"created","id":1}"#, 1);
        let batch = state.take_term_batch().unwrap();
        assert!(!state.apply_ls(batch, Err("timeout".into()), 2));
        assert!(state.take_term_batch().is_none());
        state.request_term(3);
        assert!(state.take_term_batch().unwrap().ids.contains(&3));
        assert!(state.take_term_batch().is_none());
    }

    #[test]
    fn request_term_while_waiting_for_snapshot_is_ignored() {
        let mut state = live(&[term(1, "idle", 0)]);
        assert!(!state.awaiting_snapshot());
        feed(&mut state, r#"{"type":"missed"}"#, 1);
        assert!(state.awaiting_snapshot());
        state.request_term(3);
        assert!(state.take_term_batch().is_none());
        feed(&mut state, &snapshot_line(&[term(1, "idle", 0)]), 2);
        assert!(!state.awaiting_snapshot());
        assert!(state.take_term_batch().is_none());
    }

    #[test]
    fn dirty_overflow_switches_to_full_refresh() {
        let mut state = live(&[]);
        for id in 0..4096 {
            feed(&mut state, &format!(r#"{{"type":"created","id":{id}}}"#), 1);
        }
        let batch = state.take_term_batch().unwrap();
        assert!(batch.all);
        assert!(batch.ids.is_empty());
    }

    #[test]
    fn missed_ignores_events_until_next_snapshot() {
        let mut state = live(&[term(1, "idle", 0)]);
        feed(&mut state, r#"{"type":"missed"}"#, 1);
        feed(&mut state, &status_line(1, "blocked", 5), 2);
        assert_eq!(status_of(&state, 1).info.status, Some(AgentState::Idle));
        let out = state.line(&snapshot_line(&[term(1, "blocked", 5)]), 3);
        assert_eq!(
            out,
            LineOutcome::Applied {
                changed: true,
                reconnected: false
            }
        );
        assert_eq!(status_of(&state, 1).info.status, Some(AgentState::Blocked));
    }

    #[test]
    fn reconnect_snapshot_reports_reconnected() {
        let mut state = live(&[term(1, "idle", 0)]);
        state.lost(None);
        state.connected();
        let out = state.line(&snapshot_line(&[term(1, "idle", 0)]), 1);
        assert_eq!(
            out,
            LineOutcome::Applied {
                changed: true,
                reconnected: true
            }
        );
        assert_eq!(state.snapshot().generation, 2);
    }

    #[test]
    fn stale_epoch_ls_is_ignored() {
        let mut state = live(&[term(1, "idle", 0)]);
        feed(&mut state, r#"{"type":"created","id":1}"#, 1);
        let batch = state.take_term_batch().unwrap();
        feed(&mut state, &snapshot_line(&[term(1, "working", 1)]), 2);
        assert!(!state.apply_ls(batch, Ok(vec![term(1, "done", 9)]), 3));
        assert_eq!(status_of(&state, 1).info.status, Some(AgentState::Working));
    }

    #[test]
    fn layout_rev_older_is_ignored() {
        let mut state = live(&[]);
        assert!(state.take_layout_refresh());
        assert!(state.apply_layout(Ok(r#"{"rev":5,"spaces":[]}"#.into())));
        assert!(!state.apply_layout(Ok(r#"{"rev":3,"spaces":[]}"#.into())));
        assert_eq!(state.snapshot().layout_rev, 5);
        feed(&mut state, r#"{"type":"layout","rev":5}"#, 1);
        assert!(!state.take_layout_refresh());
        feed(&mut state, r#"{"type":"layout","rev":6}"#, 2);
        assert!(state.take_layout_refresh());
    }

    #[test]
    fn layout_fetch_error_is_recorded() {
        let mut state = live(&[]);
        assert!(state.apply_layout(Ok(r#"{"rev":5,"spaces":[]}"#.into())));
        assert!(state.apply_layout(Err("timeout".into())));
        let snap = state.snapshot();
        assert_eq!(snap.last_error.as_deref(), Some("timeout"));
        assert_eq!(snap.layout_rev, 5);
    }

    #[test]
    fn malformed_layout_is_recorded() {
        let mut state = live(&[]);
        assert!(state.apply_layout(Ok("{bad".into())));
        assert!(state.snapshot().last_error.is_some());
        assert!(state.snapshot().layout_json.is_none());
        state.last_error = None;
        assert!(state.apply_layout(Ok(r#"{"spaces":[]}"#.into())));
        let snap = state.snapshot();
        assert!(snap.last_error.is_some());
        assert!(snap.layout_json.is_none());
    }

    #[test]
    fn unknown_event_type_keeps_live() {
        let mut state = live(&[]);
        let out = state.line(r#"{"type":"future_thing","x":1}"#, 1);
        assert!(matches!(out, LineOutcome::Applied { changed: false, .. }));
        assert_eq!(state.snapshot().phase, Phase::Live);
    }

    #[test]
    fn invalid_json_while_live_records_error() {
        let mut state = live(&[]);
        feed(&mut state, "{invalid", 1);
        let snap = state.snapshot();
        assert_eq!(snap.phase, Phase::Live);
        assert!(snap.last_error.is_some());
    }
}
