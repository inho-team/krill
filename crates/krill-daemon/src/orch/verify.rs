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
    queue: Mutex<Queue>,
    drained: Condvar,
    cancelled: AtomicBool,
}

#[derive(Default)]
struct Queue {
    active: usize,
    deferred: Vec<i64>,
    unreleased: Vec<Claim>,
}

struct Claim {
    dispatch: i64,
    round: u32,
    started_at: i64,
}

impl Claim {
    fn release(&self, store: &StoreHandle) -> bool {
        let result = store.with(|store| {
            store.write(|tx| {
                dispatches::release_verify_claim(tx, self.dispatch, self.round, self.started_at)
            })
        });
        if let Err(error) = result {
            diagnostic(format_args!(
                "cannot release verification for dispatch {}: {error}",
                self.dispatch
            ));
            return false;
        }
        true
    }
}

impl Verifier {
    pub(crate) fn new(home: PathBuf) -> Self {
        Self {
            home,
            queue: Mutex::new(Queue::default()),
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
        let mut queue = self.lock();
        if self.cancelled.load(Ordering::Acquire) {
            return;
        }
        queue.deferred.clear();
        queue.unreleased.retain(|claim| !claim.release(&store));
        if queue.active >= limit {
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
            Ok(_worker) => queue.active += 1,
            Err(error) => diagnostic(format_args!("cannot start a verifier: {error}")),
        }
    }

    pub(crate) fn shutdown(&self) {
        self.cancelled.store(true, Ordering::Release);
        drop(
            self.drained
                .wait_while(self.lock(), |queue| queue.active != 0)
                .unwrap_or_else(PoisonError::into_inner),
        );
    }

    fn lock(&self) -> MutexGuard<'_, Queue> {
        self.queue.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn settings(&self) -> OrchSettings {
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
            let policy = settings.policy();
            self.verify(store, server, &dispatch, &policy);
        }
    }

    fn verify(
        &self,
        store: &StoreHandle,
        server: &Weak<Server>,
        dispatch: &Dispatch,
        policy: &Policy,
    ) {
        let checked = checks::verify(store, dispatch, &self.cancelled);
        if self.cancelled.load(Ordering::Acquire) {
            return;
        }
        let Some(server) = server.upgrade() else {
            return;
        };
        let worker =
            dispatch
                .terminal_id
                .zip(dispatch.holder_pid)
                .map(|(terminal_id, holder_pid)| WorkerIdentity {
                    terminal_id,
                    holder_pid,
                });
        let conclusion = checked
            .and_then(|failure| {
                let verdict = failure
                    .as_ref()
                    .map_or(Verdict::Passed, checks::Check::verdict);
                let worker_alive = worker.is_some_and(|worker| alive(&server, worker));
                conclude(&server, dispatch.id, &verdict, worker_alive, policy)
            })
            .or_else(|error| {
                diagnostic(format_args!(
                    "cannot verify dispatch {}: {error}",
                    dispatch.id
                ));
                let internal = checks::Check::internal(&error);
                conclude(&server, dispatch.id, &internal.verdict(), false, policy)
            });
        match conclusion {
            Ok(conclusion) => {
                if let Err(error) = deliver(&server, dispatch, &conclusion, worker) {
                    diagnostic(format_args!(
                        "cannot deliver verification for dispatch {}: {error}",
                        dispatch.id
                    ));
                }
            }
            Err(error) => self.requeue(store, dispatch, &error),
        }
    }

    fn requeue(&self, store: &StoreHandle, dispatch: &Dispatch, error: &StoreError) {
        diagnostic(format_args!(
            "cannot settle verification for dispatch {}: {error}",
            dispatch.id
        ));
        let Some(started_at) = dispatch.verify_started_at else {
            return;
        };
        let claim = Claim {
            dispatch: dispatch.id,
            round: dispatch.bounce_count,
            started_at,
        };
        // A later kick makes the released dispatch eligible again without spinning on this error.
        let mut queue = self.lock();
        queue.deferred.push(dispatch.id);
        if !claim.release(store) {
            queue.unreleased.push(claim);
        }
    }
}

fn conclude(
    server: &Server,
    dispatch: i64,
    verdict: &Verdict<'_>,
    worker_alive: bool,
    policy: &Policy,
) -> Result<Conclusion, StoreError> {
    // A stop checks the dispatch and signals its worker before committing the transition.
    let _launch = server
        .receipted_runs
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    server.store.with(|store| {
        store.write(|tx| {
            dispatches::conclude_verify(tx, dispatch, verdict, worker_alive, policy, orch_now())
        })
    })
}

struct Slot<'a> {
    verifier: &'a Verifier,
    held: bool,
}

impl Slot<'_> {
    fn claim(&mut self, store: &StoreHandle, limit: usize) -> Result<Option<Dispatch>, StoreError> {
        // Retire under the same lock used by kick so a committed enqueue cannot miss its wakeup.
        let mut queue = self.verifier.lock();
        let next = if self.verifier.cancelled.load(Ordering::Acquire) || queue.active > limit {
            Ok(None)
        } else {
            store.with(|store| {
                store
                    .write(|tx| dispatches::claim_verify_excluding(tx, orch_now(), &queue.deferred))
            })
        };
        if !matches!(next, Ok(Some(_))) {
            self.release(&mut queue);
        }
        next
    }

    fn release(&mut self, queue: &mut Queue) {
        queue.active -= 1;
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
