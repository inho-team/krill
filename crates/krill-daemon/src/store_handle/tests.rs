use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use krill_core::store::{Store, StoreError};
use krill_protocol::paths::SessionPaths;

use super::StoreHandle;

static NEXT: AtomicUsize = AtomicUsize::new(0);
const SHORT_IDLE: Duration = Duration::from_millis(40);
const WAIT: Duration = Duration::from_secs(2);

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let home = std::env::temp_dir().join(format!("krill-store-{}-{id}", std::process::id()));
        fs::create_dir(&home).unwrap();
        Self(home)
    }

    fn handle(&self, timeout: Duration) -> StoreHandle {
        let paths = SessionPaths::at(self.0.clone(), "idle");
        fs::create_dir_all(&paths.root).unwrap();
        StoreHandle::with_timeout(&paths, timeout)
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn store_closes_after_idle_without_requests() {
    let fixture = Fixture::new();
    let handle = fixture.handle(SHORT_IDLE);
    assert!(!handle.shared.path.exists());
    assert!(handle.shared.lock().timer.is_none());
    handle.with(create_marker).unwrap();
    assert!(handle.shared.path.is_file());

    wait_for_timer_exit(&handle);
    assert!(handle.shared.lock().cached.is_none());
    assert_eq!(Arc::strong_count(&handle.shared), 1);
}

#[test]
fn store_reopens_after_idle_close() {
    let fixture = Fixture::new();
    let handle = fixture.handle(SHORT_IDLE);
    handle.with(create_marker).unwrap();
    wait_for_timer_exit(&handle);
    assert!(!handle.with(has_marker).unwrap());
    assert!(handle.shared.lock().timer.is_some());
}

#[test]
fn active_store_request_defers_idle_close() {
    let fixture = Fixture::new();
    let handle = fixture.handle(SHORT_IDLE);
    handle
        .with(|store| {
            create_marker(store)?;
            thread::sleep(SHORT_IDLE * 2);
            assert!(has_marker(store)?);
            Ok(())
        })
        .unwrap();
    wait_for_timer_exit(&handle);
}

#[test]
fn store_shutdown_wakes_idle_timer() {
    let fixture = Fixture::new();
    let handle = fixture.handle(Duration::from_mins(5));
    handle.with(create_marker).unwrap();
    let shared = Arc::clone(&handle.shared);
    let (done, finished) = std::sync::mpsc::channel();
    let shutdown = thread::spawn(move || {
        drop(handle);
        done.send(()).unwrap();
    });
    finished.recv_timeout(WAIT).unwrap();
    shutdown.join().unwrap();
    assert_eq!(Arc::strong_count(&shared), 1);
    let state = shared.lock();
    assert!(state.timer.is_none());
    assert!(state.cached.is_none());
}

fn wait_for_timer_exit(handle: &StoreHandle) {
    let deadline = Instant::now() + WAIT;
    loop {
        let finished = handle
            .shared
            .lock()
            .timer
            .as_ref()
            .is_some_and(thread::JoinHandle::is_finished);
        if finished {
            return;
        }
        assert!(Instant::now() < deadline, "idle timer did not exit");
        thread::sleep(Duration::from_millis(5));
    }
}

fn create_marker(store: &mut Store) -> Result<(), StoreError> {
    store.tx(|tx| {
        tx.execute_batch("CREATE TEMP TABLE marker (id INTEGER)")?;
        Ok(())
    })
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
