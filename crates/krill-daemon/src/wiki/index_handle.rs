//! Lazy wiki search index access with idle expiry.

use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use krill_core::wiki::WikiError;
use krill_core::wiki::search::SearchIndex;

const IDLE_TIMEOUT: Duration = Duration::from_mins(5);

/// Opens the search index on first use and closes it after inactivity.
///
/// Mirrors the session store handle: no file is opened and no thread runs until the first
/// request, and the timer thread exits as soon as it has closed the index.
pub(crate) struct IndexHandle {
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
    cached: Option<Cached>,
    timer: Option<JoinHandle<()>>,
}

struct Cached {
    index: SearchIndex,
    last_used: Instant,
}

impl IndexHandle {
    /// Creates a handle for the index file at `path` without opening it.
    pub(crate) fn new(path: PathBuf) -> Self {
        Self::with_timeout(path, IDLE_TIMEOUT)
    }

    /// Creates a handle that closes the index after `idle_timeout` without requests.
    pub(crate) fn with_timeout(path: PathBuf, idle_timeout: Duration) -> Self {
        Self {
            path,
            idle_timeout,
            shared: Arc::new(Shared::default()),
        }
    }

    /// Opens the index if necessary and holds exclusive access while `f` runs.
    ///
    /// # Errors
    ///
    /// Returns an error if the index cannot be opened, its timer cannot start, or `f` fails.
    pub(crate) fn with<T>(
        &self,
        f: impl FnOnce(&mut SearchIndex) -> Result<T, WikiError>,
    ) -> Result<T, WikiError> {
        let mut state = self.shared.lock();
        let State { cached, timer } = &mut *state;
        let entry = if let Some(entry) = cached {
            entry
        } else {
            // The previous timer releases this lock only once it has closed the index.
            if let Some(previous) = timer.take() {
                drop(previous.join());
            }
            let index = SearchIndex::open(&self.path)?;
            *timer = Some(self.start_timer()?);
            cached.insert(Cached {
                index,
                last_used: Instant::now(),
            })
        };
        let result = f(&mut entry.index);
        entry.last_used = Instant::now();
        self.shared.changed.notify_one();
        result
    }

    /// Reports whether the index is open right now.
    #[cfg(test)]
    pub(crate) fn is_open(&self) -> bool {
        self.shared.lock().cached.is_some()
    }

    fn start_timer(&self) -> Result<JoinHandle<()>, WikiError> {
        let shared = Arc::clone(&self.shared);
        let timeout = self.idle_timeout;
        thread::Builder::new()
            .name("wiki-index-idle".into())
            .spawn(move || shared.expire(timeout))
            .map_err(|error| WikiError::Io(io::Error::other(error)))
    }
}

impl Drop for IndexHandle {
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
mod tests {
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;

    static NEXT: AtomicUsize = AtomicUsize::new(0);
    const SHORT_IDLE: Duration = Duration::from_millis(40);
    const WAIT: Duration = Duration::from_secs(2);

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let dir =
                std::env::temp_dir().join(format!("krill-wiki-index-{}-{id}", std::process::id()));
            fs::create_dir_all(dir.join("wiki/pages")).unwrap();
            fs::write(dir.join("wiki/pages/a.md"), "맥미니에서 데몬을 돌린다").unwrap();
            Self(dir)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            drop(fs::remove_dir_all(&self.0));
        }
    }

    fn wait_closed(handle: &IndexHandle) {
        let deadline = Instant::now() + WAIT;
        while handle.is_open() {
            assert!(Instant::now() < deadline, "index stayed open");
            thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn index_closes_after_idle() {
        let fixture = Fixture::new();
        let handle = IndexHandle::with_timeout(fixture.0.join("wiki-index.db"), SHORT_IDLE);
        assert!(!handle.is_open());
        assert!(handle.shared.lock().timer.is_none());
        let root = fixture.0.join("wiki");
        let hits = handle
            .with(|index| {
                let _updated = index.refresh(&root)?;
                index.search("맥미니", 5)
            })
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert!(handle.is_open());
        wait_closed(&handle);
        assert_eq!(Arc::strong_count(&handle.shared), 1);
        // A later request reopens the same file, which still holds the pages.
        let hits = handle.with(|index| index.search("데몬", 5)).unwrap();
        assert_eq!(hits.len(), 1);
    }

    #[test]
    fn drop_stops_idle_timer() {
        let fixture = Fixture::new();
        let handle = IndexHandle::new(fixture.0.join("wiki-index.db"));
        handle.with(|_index| Ok(())).unwrap();
        let shared = Arc::clone(&handle.shared);
        drop(handle);
        assert_eq!(Arc::strong_count(&shared), 1);
        assert!(shared.lock().cached.is_none());
    }
}
