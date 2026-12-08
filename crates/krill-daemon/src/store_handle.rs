//! Lazy session database access with idle expiry.

use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use krill_core::store::{Store, StoreError};
use krill_protocol::paths::SessionPaths;

const IDLE_TIMEOUT: Duration = Duration::from_mins(5);

/// Serializes session database access and closes the connection after inactivity.
pub struct StoreHandle {
    path: PathBuf,
    idle_timeout: Duration,
    shared: Arc<Shared>,
}

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    changed: Condvar,
}

#[derive(Default)]
struct State {
    cached: Option<CachedStore>,
    timer: Option<JoinHandle<()>>,
}

struct CachedStore {
    store: Store,
    last_used: Instant,
}

impl StoreHandle {
    /// Creates a handle without opening the database or starting a timer.
    #[must_use]
    pub fn new(paths: &SessionPaths) -> Self {
        Self::with_timeout(paths, IDLE_TIMEOUT)
    }

    fn with_timeout(paths: &SessionPaths, idle_timeout: Duration) -> Self {
        Self {
            path: paths.db(),
            idle_timeout,
            shared: Arc::new(Shared::default()),
        }
    }

    /// Opens the store if necessary and holds exclusive access while the callback runs.
    ///
    /// # Errors
    ///
    /// Returns an error if opening the store, starting its timer, or running the callback fails.
    pub fn with<T>(
        &self,
        f: impl FnOnce(&mut Store) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        let mut state = self.shared.lock();
        let State { cached, timer } = &mut *state;
        let entry = if let Some(entry) = cached {
            entry
        } else {
            // The previous timer releases this lock only once it has closed the store.
            if let Some(previous) = timer.take() {
                drop(previous.join());
            }
            let store = Store::open(&self.path)?;
            *timer = Some(self.start_timer()?);
            cached.insert(CachedStore {
                store,
                last_used: Instant::now(),
            })
        };
        let result = f(&mut entry.store);
        entry.last_used = Instant::now();
        self.shared.changed.notify_one();
        result
    }

    fn start_timer(&self) -> Result<JoinHandle<()>, StoreError> {
        let shared = Arc::clone(&self.shared);
        let timeout = self.idle_timeout;
        thread::Builder::new()
            .name("core-store-idle".into())
            .spawn(move || shared.expire(timeout))
            .map_err(StoreError::IdleTimer)
    }
}

impl Drop for StoreHandle {
    fn drop(&mut self) {
        let timer = {
            let mut state = self.shared.lock();
            drop(state.cached.take());
            self.shared.changed.notify_one();
            state.timer.take()
        };
        if let Some(timer) = timer {
            drop(timer.join());
        }
    }
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn expire(&self, idle_timeout: Duration) {
        let mut state = self.lock();
        while let Some(entry) = &state.cached {
            let remaining = idle_timeout.saturating_sub(entry.last_used.elapsed());
            if remaining.is_zero() {
                drop(state.cached.take());
                return;
            }
            // Requests hold the same lock and refresh the deadline when the callback returns.
            state = self
                .changed
                .wait_timeout(state, remaining)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }
}

#[cfg(test)]
mod tests;
