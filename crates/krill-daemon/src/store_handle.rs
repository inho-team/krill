//! Lazy session database access with idle expiry.

use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use krill_core::store::{Store, StoreError};
use krill_protocol::paths::SessionPaths;

const IDLE_TIMEOUT: Duration = Duration::from_mins(5);

/// Serializes session database access and closes an expired connection on the next use.
pub struct StoreHandle {
    path: PathBuf,
    cached: Mutex<Option<CachedStore>>,
}

struct CachedStore {
    store: Store,
    last_used: Instant,
}

impl StoreHandle {
    /// Creates a handle without opening the database.
    #[must_use]
    pub fn new(paths: &SessionPaths) -> Self {
        Self {
            path: paths.db(),
            cached: Mutex::new(None),
        }
    }

    /// Opens the store if necessary and holds exclusive access while the callback runs.
    ///
    /// # Errors
    ///
    /// Returns an error if opening the store or running the callback fails.
    pub fn with<T>(
        &self,
        f: impl FnOnce(&mut Store) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        self.with_clock(Instant::now, f)
    }

    fn with_clock<T>(
        &self,
        now: impl Fn() -> Instant,
        f: impl FnOnce(&mut Store) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        let mut cached = self.cached.lock().unwrap_or_else(PoisonError::into_inner);
        let start = now();
        let mut entry = match cached.take() {
            Some(entry) if start.duration_since(entry.last_used) < IDLE_TIMEOUT => entry,
            expired => {
                drop(expired);
                CachedStore {
                    store: Store::open(&self.path)?,
                    last_used: start,
                }
            }
        };
        let result = f(&mut entry.store);
        entry.last_used = now();
        *cached = Some(entry);
        result
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::time::Instant;

    use krill_core::store::{Store, StoreError};
    use krill_protocol::paths::SessionPaths;

    use super::{IDLE_TIMEOUT, StoreHandle};

    #[test]
    fn store_handle_opens_lazily_and_reopens_after_idle() {
        let home = std::env::temp_dir().join(format!("krill-store-handle-{}", std::process::id()));
        let paths = SessionPaths::at(home.clone(), "idle");
        fs::create_dir(&home).unwrap();
        fs::create_dir_all(&paths.root).unwrap();
        let handle = StoreHandle::new(&paths);
        assert!(!paths.db().exists());

        let start = Instant::now();
        handle
            .with_clock(
                || start,
                |store| {
                    store.tx(|tx| {
                        tx.execute_batch("CREATE TEMP TABLE marker (id INTEGER)")?;
                        Ok(())
                    })
                },
            )
            .unwrap();
        assert!(paths.db().exists());
        assert!(handle.with(has_marker).unwrap());
        let start = Instant::now();
        assert!(
            !handle
                .with_clock(|| start + IDLE_TIMEOUT, has_marker)
                .unwrap()
        );
        drop(handle);
        fs::remove_dir_all(home).unwrap();
    }

    fn has_marker(store: &mut Store) -> Result<bool, StoreError> {
        store.tx(|tx| {
            let exists = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM sqlite_temp_schema WHERE name = 'marker')",
                [],
                |row| row.get(0),
            )?;
            Ok(exists)
        })
    }
}
