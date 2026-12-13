//! The daemon's wall-clock timer for agenda reminders and scheduled jobs.
//!
//! The timer thread exists only while something is pending: [`Clock::rearm`] starts it, and it
//! ends itself as soon as no reminder or enabled job is waiting. While it runs it sleeps at
//! most [`MAX_SLEEP`] at a time and then compares against the wall clock again, so a suspended
//! machine or a changed system time cannot make it oversleep by more than that.

use std::io;
#[cfg(unix)]
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::thread::{self, JoinHandle};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use krill_ai::bots::inbox::{self, InboxKind, NewInbox};
use krill_ai::bots::{agenda, jobs};
use krill_core::store::StoreError;

use crate::platform::{Wake, WakeReader};
use crate::runtime::{DomainEvent, diagnostic};
use crate::server::Server;
use crate::store_handle::StoreHandle;

/// Longest single sleep, after which the wall clock is compared again.
const MAX_SLEEP: Duration = Duration::from_mins(15);
/// Pause before handling the same overdue time again when the handler did not consume it.
const RETRY_DELAY: Duration = Duration::from_secs(5);

/// Callback run with the current Unix time in milliseconds when something has become due.
pub(crate) type OnDue = Arc<dyn Fn(i64) + Send + Sync>;

/// Returns how long to sleep before the next due time, or `None` when nothing is due.
///
/// The result is capped at 15 minutes and is zero for a time that has already passed.
pub(crate) fn sleep_for(next_due: Option<i64>, now: i64) -> Option<Duration> {
    let due = next_due?;
    let wait = u64::try_from(due.saturating_sub(now)).unwrap_or(0);
    Some(Duration::from_millis(wait).min(MAX_SLEEP))
}

/// Returns the current Unix time in milliseconds.
pub(crate) fn wall_ms() -> i64 {
    i64::try_from(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis(),
    )
    .unwrap_or(i64::MAX)
}

/// What the timer thread does next.
enum Tick {
    Exit,
    Fire(i64),
    Sleep(Duration),
}

#[derive(Default)]
struct State {
    signal: Option<Arc<Wake>>,
    worker: Option<JoinHandle<()>>,
    stopping: bool,
}

struct Inner {
    store: Arc<StoreHandle>,
    on_due: OnDue,
    #[cfg(unix)]
    share_retries: AtomicBool,
    state: Mutex<State>,
}

/// Owns the timer thread that fires due reminders and jobs.
pub(crate) struct Clock {
    inner: Arc<Inner>,
}

impl Clock {
    /// Creates a clock without starting its thread; call [`Clock::rearm`] to start it.
    pub(crate) fn new(store: Arc<StoreHandle>, on_due: OnDue) -> Self {
        Self {
            inner: Arc::new(Inner {
                store,
                on_due,
                #[cfg(unix)]
                share_retries: AtomicBool::new(false),
                state: Mutex::new(State::default()),
            }),
        }
    }

    /// Re-reads the next due time, starting the thread or waking it when something is pending.
    ///
    /// Call it after every agenda or job change and once at daemon start, never from inside a
    /// store transaction.
    pub(crate) fn rearm(&self) {
        let mut state = self.inner.lock();
        if state.stopping {
            return;
        }
        if let Some(signal) = &state.signal {
            signal.notify();
            return;
        }
        if matches!(self.inner.next_due(), Ok(None)) {
            return;
        }
        if let Some(finished) = state.worker.take() {
            drop(finished.join());
        }
        match self.spawn() {
            Ok((signal, worker)) => {
                state.signal = Some(signal);
                state.worker = Some(worker);
            }
            Err(error) => diagnostic(format_args!("cannot start the daemon clock: {error}")),
        }
    }

    fn spawn(&self) -> io::Result<(Arc<Wake>, JoinHandle<()>)> {
        let (reader, signal) = WakeReader::pair()?;
        let inner = Arc::clone(&self.inner);
        let worker = thread::Builder::new()
            .name("bots-clock".into())
            .spawn(move || inner.run(reader))?;
        Ok((signal, worker))
    }

    /// Stops the thread and waits for it to finish.
    pub(crate) fn shutdown(&self) {
        let worker = {
            let mut state = self.inner.lock();
            state.stopping = true;
            if let Some(signal) = &state.signal {
                signal.notify();
            }
            state.worker.take()
        };
        if let Some(worker) = worker {
            drop(worker.join());
        }
    }
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn next_due(&self) -> Result<Option<i64>, StoreError> {
        self.store.with(|store| {
            store.tx(|tx| {
                let reminder = agenda::next_reminder_at(tx)?;
                let job = jobs::next_due_at(tx)?;
                #[cfg(unix)]
                let retry = self
                    .share_retries
                    .load(Ordering::Acquire)
                    .then(|| krill_core::remote::host_sync::next_retry_at(tx))
                    .transpose()?
                    .flatten();
                #[cfg(not(unix))]
                let retry = None;
                Ok([reminder, job, retry].into_iter().flatten().min())
            })
        })
    }

    fn run(&self, mut reader: WakeReader) {
        let mut retrying = false;
        loop {
            reader.clear();
            let delay = match self.tick(&mut retrying) {
                Tick::Exit => return,
                Tick::Fire(now) => {
                    (self.on_due)(now);
                    continue;
                }
                Tick::Sleep(delay) => delay,
            };
            if let Err(error) = reader.wait_timeout(delay) {
                diagnostic(format_args!("daemon clock wait: {error}"));
                self.lock().signal = None;
                return;
            }
        }
    }

    /// Decides the next step while holding the state lock, so a concurrent `rearm` either sees
    /// this thread still running or finds it gone.
    fn tick(&self, retrying: &mut bool) -> Tick {
        let mut state = self.lock();
        if state.stopping {
            state.signal = None;
            return Tick::Exit;
        }
        let next = match self.next_due() {
            Ok(Some(next)) => next,
            Ok(None) => {
                state.signal = None;
                return Tick::Exit;
            }
            Err(error) => {
                diagnostic(format_args!("daemon clock cannot read due times: {error}"));
                return Tick::Sleep(MAX_SLEEP);
            }
        };
        let now = wall_ms();
        if next > now {
            *retrying = false;
            return Tick::Sleep(sleep_for(Some(next), now).unwrap_or(MAX_SLEEP));
        }
        if *retrying {
            *retrying = false;
            return Tick::Sleep(RETRY_DELAY);
        }
        *retrying = true;
        Tick::Fire(now)
    }
}

/// Builds the callback that handles everything due: reminders, then scheduled jobs.
pub(crate) fn on_due(server: Weak<Server>) -> OnDue {
    Arc::new(move |now| {
        let Some(server) = server.upgrade() else {
            return;
        };
        fire_reminders(&server, now);
        super::jobs::run_due(&server, now);
        #[cfg(unix)]
        crate::share::triggers::on_due(&server, now);
    })
}

/// Turns every reminder due by `now` into a user Inbox item, once.
///
/// Items and sent marks are written in one transaction; events go out after it commits.
fn fire_reminders(server: &Server, now: i64) {
    let fired = server.store.with(|store| {
        store.write(|tx| {
            let mut created = Vec::new();
            for (reminder, item) in agenda::due_reminders(tx, now)? {
                let pushed = inbox::push(
                    tx,
                    &NewInbox {
                        decision_id: None,
                        kind: InboxKind::Reminder,
                        title: &item.title,
                        body: item.note.as_deref().unwrap_or_default(),
                        ticket_id: item.ticket_id,
                        job_id: None,
                        agenda_id: item.id,
                        message_id: None,
                        bot: None,
                    },
                    now,
                )?;
                agenda::mark_reminded(tx, reminder, now)?;
                created.push(pushed.id);
            }
            Ok(created)
        })
    });
    match fired {
        Ok(ids) => {
            for id in ids {
                server.schedule_inbox(id);
                server.runtime.publish_domain(DomainEvent::Inbox { id });
            }
        }
        Err(error) => diagnostic(format_args!("cannot fire reminders: {error}")),
    }
}

#[cfg(unix)]
impl Clock {
    pub(crate) fn set_share_retries(&self, enabled: bool) {
        self.inner.share_retries.store(enabled, Ordering::Release);
        self.rearm();
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::sleep_for;

    #[test]
    fn sleep_is_capped_at_fifteen_minutes() {
        let now = 1_000;
        let three_hours = 3 * 60 * 60 * 1_000;
        assert_eq!(
            sleep_for(Some(now + three_hours), now),
            Some(Duration::from_mins(15))
        );
    }

    #[test]
    fn no_due_means_no_thread() {
        assert_eq!(sleep_for(None, 5), None);
    }

    #[cfg(unix)]
    #[test]
    fn clock_exits_after_the_last_host_retry_is_cleared() {
        use std::fs;
        use std::sync::Arc;
        use std::sync::mpsc;
        use std::thread;
        use std::time::Instant;

        use krill_core::remote::host_sync::PeerSync;
        use krill_core::remote::hosts::Host;
        use krill_protocol::paths::SessionPaths;

        use super::{Clock, wall_ms};
        use crate::store_handle::StoreHandle;

        let root = std::env::temp_dir().join(format!("krill-retry-clock-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let paths = SessionPaths::at(root.clone(), "clock-test");
        fs::create_dir_all(&paths.root).unwrap();
        let store = Arc::new(StoreHandle::new(&paths));
        let host = Host {
            id: Host::id_for(&[1; 32]),
            name: "peer".into(),
            public_key: [1; 32],
            addresses: Vec::new(),
            paired_at: 1,
            removed_at: None,
        };
        store
            .with(|db| {
                db.upsert_host(&host)?;
                db.save_peer_sync(
                    &host.id,
                    &PeerSync {
                        retry_at: Some(1),
                        ..PeerSync::default()
                    },
                )
            })
            .unwrap();
        let (record, fired) = mpsc::channel();
        let on_due = {
            let store = Arc::clone(&store);
            Arc::new(move |now: i64| {
                let _claimed = store.with(|db| db.take_due_sync_retries(now)).unwrap();
                record.send(now).unwrap();
            })
        };
        let clock = Clock::new(Arc::clone(&store), on_due);
        assert!(clock.inner.lock().worker.is_none());
        clock.set_share_retries(true);
        assert!(fired.recv_timeout(Duration::from_secs(3)).unwrap() <= wall_ms());
        let deadline = Instant::now() + Duration::from_secs(3);
        while clock.inner.lock().signal.is_some() {
            assert!(Instant::now() < deadline);
            thread::sleep(Duration::from_millis(10));
        }
        assert!(clock.inner.next_due().unwrap().is_none());
        clock.shutdown();
        drop(clock);
        drop(store);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn overdue_sleeps_zero_and_near_due_sleeps_exactly() {
        assert_eq!(sleep_for(Some(10), 20), Some(Duration::ZERO));
        assert_eq!(
            sleep_for(Some(1_500), 1_000),
            Some(Duration::from_millis(500))
        );
    }
}
