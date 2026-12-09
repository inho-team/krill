//! Follows running job terminals and ends them when they finish, block or fall silent.
//!
//! Status and exit events arrive through a runtime event subscription. Output activity is not
//! an event, so each pass also compares the terminal's output end offset and status report
//! sequence; any change counts as activity for the inactivity limit.

use std::sync::mpsc::RecvTimeoutError;
use std::time::{Duration, Instant};

use krill_core::bots::jobs::RunStatus;
use krill_core::status::AgentState;

use super::JobTimings;
use super::finish::{self, Outcome};
use crate::platform::TERMINATE_SIGNAL;
use crate::runtime::{Runtime, RuntimeEvent, TermId, TermInfo, TermState, diagnostic};
use crate::server::Server;

/// Longest wait between passes; it also bounds how long shutdown waits for this thread.
const TICK: Duration = Duration::from_secs(1);
/// Time after SIGTERM before the terminal is released by force.
const KILL_AFTER: Duration = Duration::from_secs(10);

/// Why the daemon ended a job session.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Stop {
    /// The agent finished and the grace period passed.
    Finished,
    /// No output or status change for the inactivity limit.
    Inactive,
    /// The job was removed.
    Removed,
}

/// One running job terminal.
#[derive(Debug)]
pub(super) struct Watched {
    pub(super) job: i64,
    terminal: TermId,
    timings: JobTimings,
    activity: Instant,
    output_end: Option<u64>,
    status_seq: u64,
    /// When the agent turned done or idle, while it stays so.
    settled: Option<Instant>,
    blocked: bool,
    blocked_reported: bool,
    exited: bool,
    stopped: Option<(Stop, Instant)>,
}

/// What one pass over a watched terminal decided.
#[derive(Debug, PartialEq, Eq)]
enum Verdict {
    Running,
    Blocked,
    Ended(Outcome),
}

impl Watched {
    pub(super) fn new(job: i64, terminal: TermId, timings: JobTimings) -> Self {
        Self {
            job,
            terminal,
            timings,
            activity: Instant::now(),
            output_end: None,
            status_seq: 0,
            settled: None,
            blocked: false,
            blocked_reported: false,
            exited: false,
            stopped: None,
        }
    }

    /// Sends SIGTERM once and remembers why.
    pub(super) fn stop(&mut self, runtime: &Runtime, why: Stop) {
        if self.stopped.is_some() {
            return;
        }
        self.stopped = Some((why, Instant::now()));
        if let Err(error) = runtime.signal(self.terminal, TERMINATE_SIGNAL) {
            diagnostic(format_args!(
                "cannot stop job terminal {}: {error}",
                self.terminal.0
            ));
        }
    }

    fn status(&mut self, status: Option<AgentState>, now: Instant) {
        match status {
            Some(AgentState::Done | AgentState::Idle) => {
                self.unblock(now);
                let _since = self.settled.get_or_insert(now);
            }
            Some(AgentState::Working) => {
                self.unblock(now);
                self.settled = None;
            }
            Some(AgentState::Blocked) => {
                self.settled = None;
                self.blocked = true;
            }
            None => {}
        }
    }

    /// Leaves the blocked state; the inactivity limit starts over from here.
    fn unblock(&mut self, now: Instant) {
        if self.blocked {
            self.activity = now;
        }
        self.blocked = false;
        self.blocked_reported = false;
    }

    fn observe(&mut self, info: &TermInfo, output_end: Option<u64>, now: Instant) {
        if output_end != self.output_end || info.status_seq != self.status_seq {
            self.output_end = output_end;
            self.status_seq = info.status_seq;
            self.activity = now;
        }
        self.status(info.status, now);
    }

    fn outcome(&self) -> Outcome {
        let terminal = Some(self.terminal);
        match self.stopped {
            Some((Stop::Inactive, _)) => Outcome {
                terminal,
                ..Outcome::failed(inactive_reason(self.timings.inactivity))
            },
            Some((Stop::Finished | Stop::Removed, _)) => Outcome::ended(RunStatus::Ok, terminal),
            None if self.settled.is_some() => Outcome::ended(RunStatus::Ok, terminal),
            None => Outcome {
                terminal,
                ..Outcome::failed("the agent exited before finishing")
            },
        }
    }

    /// Decides what to do now and returns how long until the next decision is due.
    fn pass(&mut self, runtime: &Runtime, now: Instant) -> (Verdict, Duration) {
        let info = runtime
            .terminal(self.terminal)
            .ok()
            .filter(|info| !matches!(info.state, TermState::Exited(_)));
        let Some(info) = info.filter(|_| !self.exited) else {
            return (Verdict::Ended(self.outcome()), TICK);
        };
        self.observe(&info, runtime.output_end(self.terminal), now);
        if let Some((_, at)) = self.stopped {
            if now.duration_since(at) >= KILL_AFTER {
                drop(runtime.release(self.terminal));
            }
            return (Verdict::Running, TICK);
        }
        if self.blocked {
            // A blocked agent waits for the person; silence while it waits is not a failure.
            self.activity = now;
        }
        let finished_at = self.settled.map(|since| since + self.timings.grace);
        let silent_at = self.activity + self.timings.inactivity;
        if finished_at.is_some_and(|at| at <= now) {
            self.stop(runtime, Stop::Finished);
        } else if silent_at <= now {
            self.stop(runtime, Stop::Inactive);
        }
        let next = finished_at.map_or(silent_at, |at| at.min(silent_at));
        let wait = next.saturating_duration_since(now).min(TICK);
        if self.blocked && !self.blocked_reported {
            self.blocked_reported = true;
            return (Verdict::Blocked, wait);
        }
        (Verdict::Running, wait)
    }
}

fn inactive_reason(limit: Duration) -> String {
    let minutes = limit.as_secs().div_ceil(60);
    let unit = if minutes == 1 { "minute" } else { "minutes" };
    format!("no output or status change for {minutes} {unit}")
}

/// Results of one pass over every watched terminal.
#[derive(Default)]
struct Pass {
    ended: Vec<(i64, i64, Outcome)>,
    blocked: Vec<(i64, TermId)>,
    wait: Option<Duration>,
}

fn pass_all(server: &Server) -> Pass {
    let now = Instant::now();
    let mut pass = Pass::default();
    let mut state = server.jobs.lock();
    state.watched.retain(|&run, watched| {
        let (verdict, wait) = watched.pass(&server.runtime, now);
        pass.wait = Some(pass.wait.map_or(wait, |current| current.min(wait)));
        match verdict {
            Verdict::Running => true,
            Verdict::Blocked => {
                pass.blocked.push((watched.job, watched.terminal));
                true
            }
            Verdict::Ended(outcome) => {
                pass.ended.push((run, watched.job, outcome));
                false
            }
        }
    });
    pass
}

fn apply(server: &Server, event: &RuntimeEvent) {
    let now = Instant::now();
    let mut state = server.jobs.lock();
    match *event {
        RuntimeEvent::Status(status) => {
            for watched in state.watched.values_mut() {
                if watched.terminal.0 == status.term {
                    watched.activity = now;
                    watched.status(status.display, now);
                }
            }
        }
        RuntimeEvent::Exited(id, _) => {
            for watched in state.watched.values_mut() {
                if watched.terminal == id {
                    watched.exited = true;
                }
            }
        }
        _ => {}
    }
}

/// Clears the watching flag when nothing is left, so the thread can end.
fn done(server: &Server) -> bool {
    let mut state = server.jobs.lock();
    if state.watched.is_empty() || state.stopping {
        state.watching = false;
        return true;
    }
    false
}

/// Body of the watch thread; returns once no job terminal is left or the daemon stops.
pub(super) fn run(server: &Server) {
    let mut events = server.runtime.subscribe_events();
    loop {
        let pass = pass_all(server);
        for (job, terminal) in pass.blocked {
            finish::report_blocked(server, job, terminal);
        }
        let ended = !pass.ended.is_empty();
        for (run, job, outcome) in pass.ended {
            finish::close(server, run, job, &outcome);
        }
        if ended {
            server.jobs.pump(server);
        }
        if done(server) {
            return;
        }
        match events.recv_timeout(pass.wait.unwrap_or(TICK)) {
            Ok(event) => apply(server, &event),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => events = server.runtime.subscribe_events(),
        }
        while let Ok(event) = events.try_recv() {
            apply(server, &event);
        }
        if events.missed() {
            events = server.runtime.subscribe_events();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn watched() -> Watched {
        Watched::new(
            1,
            TermId(7),
            JobTimings {
                grace: Duration::from_secs(30),
                inactivity: Duration::from_mins(30),
            },
        )
    }

    #[test]
    fn done_then_working_clears_settled_time() {
        let mut watched = watched();
        let now = Instant::now();
        watched.status(Some(AgentState::Done), now);
        assert_eq!(watched.settled, Some(now));
        watched.status(Some(AgentState::Idle), now + TICK);
        assert_eq!(watched.settled, Some(now));
        watched.status(Some(AgentState::Working), now + TICK);
        assert_eq!(watched.settled, None);
    }

    #[test]
    fn blocked_is_reported_again_after_working() {
        let mut watched = watched();
        let now = Instant::now();
        watched.status(Some(AgentState::Blocked), now);
        assert!(watched.blocked && !watched.blocked_reported);
        watched.blocked_reported = true;
        watched.status(Some(AgentState::Working), now);
        assert!(!watched.blocked && !watched.blocked_reported);
    }

    #[test]
    fn leaving_blocked_restarts_inactivity_clock() {
        let mut watched = watched();
        let start = watched.activity;
        watched.status(Some(AgentState::Blocked), start);
        let later = start + Duration::from_mins(45);
        watched.status(Some(AgentState::Idle), later);
        assert_eq!(watched.activity, later);
        assert!(!watched.blocked);
        assert_eq!(watched.settled, Some(later));
    }

    #[test]
    fn outcome_depends_on_how_the_session_ended() {
        let mut watched = watched();
        assert_eq!(watched.outcome().status, RunStatus::Failed);
        watched.settled = Some(Instant::now());
        assert_eq!(watched.outcome().status, RunStatus::Ok);
        watched.stopped = Some((Stop::Inactive, Instant::now()));
        let outcome = watched.outcome();
        assert_eq!(outcome.status, RunStatus::Failed);
        assert_eq!(
            outcome.reason.as_deref(),
            Some("no output or status change for 30 minutes")
        );
        assert_eq!(outcome.terminal, Some(TermId(7)));
    }
}
