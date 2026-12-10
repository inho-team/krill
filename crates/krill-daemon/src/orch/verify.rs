//! Verification of worker completion reports.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, Weak};
use std::thread;

use krill_core::orch::dispatches::{self, Conclusion, Dispatch, Policy, Verdict, WorkerIdentity};
use krill_core::orch::settings::{self, OrchSettings};
use krill_core::store::StoreError;

use crate::runtime::{TermId, TermState, diagnostic};
use crate::server::{Server, orch_now};
use crate::store_handle::StoreHandle;

mod checks;
pub mod process;

/// Runs durable verification claims only while reports are waiting.
pub(crate) struct Verifier {
    home: PathBuf,
    active: Mutex<usize>,
    drained: Condvar,
    cancelled: AtomicBool,
}

impl Verifier {
    pub(crate) fn new(home: PathBuf) -> Self {
        Self {
            home,
            active: Mutex::new(0),
            drained: Condvar::new(),
            cancelled: AtomicBool::new(false),
        }
    }

    pub(crate) fn kick(self: &Arc<Self>, server: Weak<Server>) {
        let Some(current) = server.upgrade() else {
            return;
        };
        let store = Arc::clone(&current.store);
        drop(current);
        let limit = self.settings().max_parallel_checks;
        let mut active = self.lock();
        if self.cancelled.load(Ordering::Acquire) || *active >= limit {
            return;
        }
        match store.with(|store| store.tx(dispatches::queued_checks)) {
            Ok(0) => return,
            Ok(_) => {}
            Err(error) => {
                diagnostic(format_args!("cannot read the verification queue: {error}"));
                return;
            }
        }
        let verifier = Arc::clone(self);
        match thread::Builder::new()
            .name("orch-verify".into())
            .spawn(move || verifier.run(&store, &server))
        {
            Ok(_worker) => *active += 1,
            Err(error) => diagnostic(format_args!("cannot start a verifier: {error}")),
        }
    }

    pub(crate) fn shutdown(&self) {
        self.cancelled.store(true, Ordering::Release);
        drop(
            self.drained
                .wait_while(self.lock(), |active| *active != 0)
                .unwrap_or_else(PoisonError::into_inner),
        );
    }

    fn lock(&self) -> MutexGuard<'_, usize> {
        self.active.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn settings(&self) -> OrchSettings {
        settings::load(&self.home).unwrap_or_else(|error| {
            diagnostic(format_args!("cannot read orchestration settings: {error}"));
            OrchSettings::default()
        })
    }

    fn run(&self, store: &StoreHandle, server: &Weak<Server>) {
        let mut slot = Slot {
            verifier: self,
            held: true,
        };
        loop {
            let settings = self.settings();
            let dispatch = match slot.claim(store, settings.max_parallel_checks) {
                Ok(Some(dispatch)) => dispatch,
                Ok(None) => return,
                Err(error) => {
                    diagnostic(format_args!("cannot claim a verification: {error}"));
                    return;
                }
            };
            let policy = Policy {
                handover_after: settings.handover_after,
            };
            if let Err(error) = self.verify(store, server, &dispatch, &policy) {
                diagnostic(format_args!(
                    "cannot verify dispatch {}: {error}",
                    dispatch.id
                ));
            }
        }
    }

    fn verify(
        &self,
        store: &StoreHandle,
        server: &Weak<Server>,
        dispatch: &Dispatch,
        policy: &Policy,
    ) -> Result<(), StoreError> {
        let failure = checks::verify(store, dispatch, &self.cancelled)?;
        if self.cancelled.load(Ordering::Acquire) {
            return Ok(());
        }
        let Some(server) = server.upgrade() else {
            return Ok(());
        };
        let worker =
            dispatch
                .terminal_id
                .zip(dispatch.holder_pid)
                .map(|(terminal_id, holder_pid)| WorkerIdentity {
                    terminal_id,
                    holder_pid,
                });
        let worker_alive = worker.is_some_and(|worker| alive(&server, worker));
        let verdict = failure
            .as_ref()
            .map_or(Verdict::Passed, checks::Check::verdict);
        let conclusion = store.with(|store| {
            store.write(|tx| {
                dispatches::conclude_verify(
                    tx,
                    dispatch.id,
                    &verdict,
                    worker_alive,
                    policy,
                    orch_now(),
                )
            })
        })?;
        deliver(&server, dispatch, &conclusion, worker)
    }
}

struct Slot<'a> {
    verifier: &'a Verifier,
    held: bool,
}

impl Slot<'_> {
    fn claim(&mut self, store: &StoreHandle, limit: usize) -> Result<Option<Dispatch>, StoreError> {
        // Retire under the same lock used by kick so a committed enqueue cannot miss its wakeup.
        let mut active = self.verifier.lock();
        let next = if self.verifier.cancelled.load(Ordering::Acquire) || *active > limit {
            Ok(None)
        } else {
            store.with(|store| store.write(|tx| dispatches::claim_verify(tx, orch_now())))
        };
        if !matches!(next, Ok(Some(_))) {
            self.release(&mut active);
        }
        next
    }

    fn release(&mut self, active: &mut usize) {
        *active -= 1;
        self.held = false;
        self.verifier.drained.notify_all();
    }
}

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        if self.held {
            self.release(&mut self.verifier.lock());
        }
    }
}

fn alive(server: &Server, worker: WorkerIdentity) -> bool {
    server
        .runtime
        .terminal(TermId(worker.terminal_id))
        .is_ok_and(|terminal| {
            !matches!(
                terminal.state,
                TermState::Exited(_) | TermState::Unreachable
            ) && terminal.holder_pid == worker.holder_pid
                && terminal.agent.is_some()
        })
}

fn deliver(
    server: &Server,
    dispatch: &Dispatch,
    conclusion: &Conclusion,
    worker: Option<WorkerIdentity>,
) -> Result<(), StoreError> {
    use krill_core::orch::messages;

    let (sequence, finished) = match conclusion {
        Conclusion::Completed { report } | Conclusion::TakeoverFailed { report } => (report, true),
        Conclusion::Failed { escalation } | Conclusion::Handover { escalation } => {
            (escalation, true)
        }
        Conclusion::Bounced { note } => (note, false),
        Conclusion::Superseded => return Ok(()),
    };
    if finished
        && !dispatch.keep_open
        && let Some(worker) = worker
    {
        crate::server::orch_close_worker(server, worker);
    }
    let message = server
        .store
        .with(|store| store.tx(|tx| messages::get(tx, *sequence)))?;
    if let Some(message) = message {
        crate::server::orch_notify(server, message.recipient_terminal_id);
    }
    Ok(())
}
