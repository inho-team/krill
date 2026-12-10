//! File notifications scoped to open documents and their parent directories.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(not(target_os = "macos"))]
mod portable;

#[cfg(target_os = "macos")]
pub(crate) use macos::{FileWatcher, reserve_descriptors};
#[cfg(not(target_os = "macos"))]
pub(crate) use portable::FileWatcher;

const DEBOUNCE: Duration = Duration::from_millis(100);
type ChangeCallback = dyn Fn(&Path) + Send + Sync;

fn normalize(path: &Path) -> Option<PathBuf> {
    Some(path.parent()?.canonicalize().ok()?.join(path.file_name()?))
}

struct WorkerCount(Arc<AtomicUsize>);

impl WorkerCount {
    fn new(workers: Arc<AtomicUsize>) -> Self {
        let _prior = workers.fetch_add(1, Ordering::AcqRel);
        Self(workers)
    }
}

impl Drop for WorkerCount {
    fn drop(&mut self) {
        let _prior = self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::mpsc::{self, Receiver};
    use std::time::{Duration, Instant};

    use super::FileWatcher;
    use crate::editor::docs::Watch;

    const EVENT_WAIT: Duration = Duration::from_secs(2);

    struct Fixture {
        path: PathBuf,
        watcher: Arc<FileWatcher>,
        messages: Receiver<(PathBuf, Option<Vec<u8>>)>,
    }

    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!("krill-watch-{}-{id}", std::process::id()));
            fs::create_dir(&dir).unwrap();
            let path = dir.join("a.txt");
            fs::write(&path, "old").unwrap();
            let (send, messages) = mpsc::channel();
            let watcher = FileWatcher::new(Box::new(move |path| {
                let _result = send.send((path.to_path_buf(), fs::read(path).ok()));
            }));
            watcher.watch(&path);
            Self {
                path,
                watcher,
                messages,
            }
        }

        fn changed(&self, expected: Option<&[u8]>) {
            let deadline = Instant::now() + EVENT_WAIT;
            let event = std::iter::from_fn(|| {
                self.messages
                    .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                    .ok()
            })
            .find(|(_, bytes)| bytes.as_deref() == expected);
            assert_eq!(event.map(|(path, _)| path), Some(self.path.clone()));
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            self.watcher.unwatch(&self.path);
            if let Some(parent) = self.path.parent() {
                let _cleanup = fs::remove_dir_all(parent);
            }
        }
    }

    #[test]
    fn atomic_rename_by_agent_is_seen() {
        let f = Fixture::new();
        krill_core::editor::file::write_atomic(&f.path, b"replacement").unwrap();
        f.changed(Some(b"replacement"));
        fs::write(&f.path, "another").unwrap();
        f.changed(Some(b"another"));
    }

    #[test]
    fn plain_write_is_seen() {
        let f = Fixture::new();
        fs::write(&f.path, "ordinary write").unwrap();
        f.changed(Some(b"ordinary write"));
    }

    #[test]
    fn deleted_then_recreated_is_seen() {
        let f = Fixture::new();
        fs::remove_file(&f.path).unwrap();
        f.changed(None);
        fs::write(&f.path, "again").unwrap();
        f.changed(Some(b"again"));
    }

    #[test]
    fn sibling_file_is_ignored() {
        let f = Fixture::new();
        fs::write(f.path.with_file_name("b.txt"), "new").unwrap();
        assert!(f.messages.recv_timeout(Duration::from_millis(500)).is_err());
    }

    #[test]
    fn watch_thread_exits_when_last_path_is_unwatched() {
        let f = Fixture::new();
        assert!(f.watcher.is_running());
        f.watcher.unwatch(&f.path);
        let deadline = Instant::now() + Duration::from_secs(1);
        while f.watcher.is_running() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(!f.watcher.is_running());
    }

    #[test]
    fn burst_is_debounced() {
        let f = Fixture::new();
        for _ in 0..20 {
            fs::write(&f.path, "updated").unwrap();
        }
        f.changed(Some(b"updated"));
        let mut count = 1;
        while f.messages.recv_timeout(Duration::from_millis(350)).is_ok() {
            count += 1;
        }
        assert!(count <= 2);
    }
}
