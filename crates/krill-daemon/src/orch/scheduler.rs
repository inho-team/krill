use std::io;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use krill_core::orch::delivery::{Decision, decide};
use krill_core::orch::preamble::pointer_text;

use crate::platform::WakeReader;
use crate::runtime::{EventSub, Runtime, RuntimeEvent, TermId, diagnostic};

use super::{Inner, Pending, State};

const RETRY_DELAY: Duration = Duration::from_secs(2);
const ENTER_DELAY: Duration = Duration::from_millis(500);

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
            if let Some(next) = state.pending.values().map(|pending| pending.at()).min() {
                return Some(next.saturating_duration_since(Instant::now()));
            }
        }
        state.pending.clear();
        state.signal = None;
        None
    }

    fn apply_events(state: &mut State, events: &mut EventSub, runtime: &Runtime) {
        let now = Instant::now();
        for event in events.try_iter().take(1000) {
            let terminal = match event {
                RuntimeEvent::Created(id) | RuntimeEvent::Exited(id, _) => id,
                RuntimeEvent::Status(status) => TermId(status.term),
            };
            if let Some(Pending::Retry(at)) = state.pending.get_mut(&terminal) {
                *at = now;
            }
        }
        if events.missed()
            && let Some(signal) = &state.signal
        {
            *events = runtime.orchestration_events(Arc::downgrade(signal));
            for at in state.pending.values_mut().filter_map(retry_time) {
                *at = now;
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
            Pending::Enter { receipt, .. } => {
                Self::submit(runtime, terminal, waiting);
                return Some(receipt.map_or_else(|| Pending::Retry(Instant::now()), record_later));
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
                return Some(retry());
            }
        };
        if mailbox.unread == 0 || mailbox.pointer_outstanding {
            return None;
        }
        let snapshot = runtime.orchestration_snapshot(terminal, waiting)?;
        if decide(&snapshot, Instant::now()) != Decision::Deliver {
            return Some(retry());
        }
        let pointer = pointer_text(terminal.0, mailbox.unread);
        if let Err(error) = runtime.input(terminal, pointer.as_bytes()) {
            Self::report(terminal, &error);
            return Some(retry());
        }
        let at = Instant::now() + ENTER_DELAY;
        let receipt = (!self.record(terminal, mailbox.through)).then_some(mailbox.through);
        Some(Pending::Enter { at, receipt })
    }

    fn submit(runtime: &Runtime, terminal: TermId, waiting: bool) {
        if let Some(snapshot) = runtime.orchestration_snapshot(terminal, waiting)
            && decide(&snapshot, Instant::now()) == Decision::Deliver
            && let Err(error) = runtime.input(terminal, b"\r")
        {
            Self::report(terminal, &error);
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

fn retry_time(pending: &mut Pending) -> Option<&mut Instant> {
    match pending {
        Pending::Retry(at) => Some(at),
        Pending::Enter { .. } | Pending::Record { .. } => None,
    }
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
