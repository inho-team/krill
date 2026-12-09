use std::io;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use krill_core::orch::preamble::pointer_text;

use crate::platform::{TERMINATE_SIGNAL, WakeReader};
use crate::runtime::{EventSub, InputDisposition, Runtime, RuntimeEvent, TermId, diagnostic};

use super::{Inner, MailboxState, Pending, State};

const RETRY_DELAY: Duration = Duration::from_secs(2);
const ENTER_DELAY: Duration = Duration::from_millis(500);
const PASTE_START: &str = "\x1b[200~";
const PASTE_END: &str = "\x1b[201~";

impl Inner {
    pub(super) fn start_worker(self: &Arc<Self>, state: &mut State) -> io::Result<()> {
        if let Some(signal) = &state.signal {
            signal.notify();
            return Ok(());
        }
        let Some(runtime) = self.runtime.upgrade() else {
            return Err(io::ErrorKind::NotConnected.into());
        };
        let (reader, signal) = WakeReader::pair()?;
        let events = runtime.orchestration_events(Arc::downgrade(&signal));
        let inner = Arc::clone(self);
        let _worker = thread::Builder::new()
            .name("orch-wake".into())
            .spawn(move || inner.run(reader, events))?;
        state.signal = Some(signal);
        Ok(())
    }

    fn run(&self, mut reader: WakeReader, mut events: EventSub) {
        loop {
            reader.clear();
            let Some(delay) = self.tick(&mut events) else {
                return;
            };
            if let Err(error) = reader.wait_timeout(delay) {
                diagnostic(format_args!("orchestration wake listener: {error}"));
                self.lock().signal = None;
                return;
            }
        }
    }

    fn tick(&self, events: &mut EventSub) -> Option<Duration> {
        let mut state = self.lock();
        if let Some(runtime) = self.runtime.upgrade().filter(|_| !state.stopping) {
            Self::apply_events(&mut state, events, &runtime);
            self.run_ready(&mut state, &runtime);
            Self::close_ready(&mut state, &runtime);
            let next = state
                .pending
                .values()
                .map(|pending| pending.at())
                .chain(state.closing.values().map(|(at, _)| *at))
                .min();
            if let Some(next) = next {
                return Some(next.saturating_duration_since(Instant::now()));
            }
        }
        state.pending.clear();
        state.signal = None;
        None
    }

    fn close_ready(state: &mut State, runtime: &Runtime) {
        state.closing.retain(|&terminal, &mut (at, holder_pid)| {
            if at > Instant::now() {
                return true;
            }
            if runtime
                .terminal(terminal)
                .is_ok_and(|info| info.holder_pid == holder_pid)
                && let Err(error) = runtime.signal(terminal, TERMINATE_SIGNAL)
            {
                Self::report(terminal, &error);
            }
            false
        });
    }

    fn apply_events(state: &mut State, events: &mut EventSub, runtime: &Runtime) {
        let now = Instant::now();
        for event in events.try_iter().take(1000) {
            let terminal = match event {
                RuntimeEvent::Created(id) => id,
                RuntimeEvent::Exited(id, _) => {
                    let _closure = state.closing.remove(&id);
                    id
                }
                RuntimeEvent::Status(status) => TermId(status.term),
                RuntimeEvent::Domain(_)
                | RuntimeEvent::Size { .. }
                | RuntimeEvent::Power { .. }
                | RuntimeEvent::AgentUpdate { .. }
                | RuntimeEvent::Usage { .. }
                | RuntimeEvent::UsageIndexed
                | RuntimeEvent::Layout { .. }
                | RuntimeEvent::Agent { .. } => continue,
            };
            if let Some(job) = state.pending.get_mut(&terminal) {
                job.expedite(now);
            }
        }
        if events.missed()
            && let Some(signal) = &state.signal
        {
            *events = runtime.orchestration_events(Arc::downgrade(signal));
            for job in state.pending.values_mut() {
                job.expedite(now);
            }
        }
    }

    fn run_ready(&self, state: &mut State, runtime: &Runtime) {
        let now = Instant::now();
        let State {
            pending, waiters, ..
        } = state;
        pending.retain(|&terminal, job| {
            if job.at() > now {
                return true;
            }
            let waiting = waiters.contains_key(&terminal);
            let Some(next) = self.attempt(runtime, terminal, waiting, *job) else {
                return false;
            };
            *job = next;
            true
        });
    }

    fn attempt(
        &self,
        runtime: &Runtime,
        terminal: TermId,
        waiting: bool,
        job: Pending,
    ) -> Option<Pending> {
        match job {
            Pending::Enter { through, .. } => {
                return self.submit(runtime, terminal, waiting, through);
            }
            Pending::Record { through, .. } => {
                return Some(if self.record(terminal, through) {
                    Pending::Retry(Instant::now())
                } else {
                    record_later(through)
                });
            }
            Pending::Retry(_) => {}
        }
        if waiting {
            self.available.notify_all();
            return None;
        }
        let mailbox = match self.mailbox.state(terminal) {
            Ok(mailbox) => mailbox,
            Err(error) => {
                Self::report(terminal, &error);
                return (!runtime.orchestration_dormant(terminal)).then(retry);
            }
        };
        if mailbox.unread == 0 || mailbox.pointer_outstanding {
            return None;
        }
        let text = match self.text(runtime, terminal, mailbox) {
            Ok(text) => text,
            Err(next) => return next,
        };
        match write(runtime, terminal, text.as_bytes(), waiting) {
            InputDisposition::Written => Some(Pending::Enter {
                at: Instant::now() + ENTER_DELAY,
                through: mailbox.through,
                deferred: false,
            }),
            InputDisposition::Deferred => Some(retry()),
            InputDisposition::Dormant => None,
        }
    }

    /// Chooses the pointer or the composed mail text; `Err` carries the job's next step.
    fn text(
        &self,
        runtime: &Runtime,
        terminal: TermId,
        mailbox: MailboxState,
    ) -> Result<String, Option<Pending>> {
        match self.mailbox.compose(terminal, mailbox.through) {
            Ok(Some(body)) if body.is_empty() => Err(None),
            // Mail typed before the agent's first status report can land before its prompt
            // exists and be lost, so wait until the agent reports in.
            Ok(Some(_)) if !reported(runtime, terminal) => {
                Err((!runtime.orchestration_dormant(terminal)).then(retry))
            }
            Ok(Some(body)) => Ok(bracketed(&body)),
            Ok(None) => Ok(pointer_text(terminal.0, mailbox.unread)),
            Err(error) => {
                Self::report(terminal, &error);
                Err(Some(retry()))
            }
        }
    }

    fn submit(
        &self,
        runtime: &Runtime,
        terminal: TermId,
        waiting: bool,
        through: u64,
    ) -> Option<Pending> {
        match write(runtime, terminal, b"\r", waiting) {
            InputDisposition::Written if self.record(terminal, through) => {
                Some(Pending::Retry(Instant::now()))
            }
            InputDisposition::Written => Some(record_later(through)),
            InputDisposition::Deferred => Some(Pending::Enter {
                at: Instant::now() + RETRY_DELAY,
                through,
                deferred: true,
            }),
            InputDisposition::Dormant => None,
        }
    }

    fn record(&self, terminal: TermId, through: u64) -> bool {
        match self.mailbox.mark_pointer_delivered(terminal, through) {
            Ok(()) => true,
            Err(error) => {
                Self::report(terminal, &error);
                false
            }
        }
    }
}

fn write(runtime: &Runtime, terminal: TermId, bytes: &[u8], waiting: bool) -> InputDisposition {
    match runtime.orchestration_input(terminal, bytes, waiting) {
        Ok(disposition) => disposition,
        Err(error) => {
            Inner::report(terminal, &error);
            InputDisposition::Deferred
        }
    }
}

fn reported(runtime: &Runtime, terminal: TermId) -> bool {
    runtime
        .terminal(terminal)
        .is_ok_and(|info| info.status.is_some())
}

/// Wraps text in a bracketed paste so its newlines do not submit it early.
fn bracketed(body: &str) -> String {
    // Escape and control bytes could end the paste early or drive the terminal, so only
    // newlines and tabs survive.
    let body: String = body
        .chars()
        .filter(|&ch| ch == '\n' || ch == '\t' || !ch.is_control())
        .collect();
    format!("{PASTE_START}{body}{PASTE_END}")
}

fn retry() -> Pending {
    Pending::Retry(Instant::now() + RETRY_DELAY)
}

fn record_later(through: u64) -> Pending {
    Pending::Record {
        at: Instant::now() + RETRY_DELAY,
        through,
    }
}

#[cfg(test)]
mod tests {
    use super::bracketed;

    #[test]
    fn bracketed_paste_strips_control_bytes() {
        assert_eq!(
            bracketed("a\x1b[20\x1b[201~1~\r\n\tb\x07"),
            "\x1b[200~a[20[201~1~\n\tb\x1b[201~"
        );
    }
}
