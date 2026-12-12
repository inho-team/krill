use std::path::PathBuf;
use std::sync::{Arc, Mutex, Weak, mpsc};
use std::thread;
use std::time::Duration;

use krill_protocol::usage::UsageProvider;

use super::{ClaudeLimits, IndexState, IndexStatus, LatestLimits, Usage};

#[test]
fn start_index_returns_and_releases_progress_during_discovery() {
    let usage = Arc::new(Usage {
        runtime: Weak::new(),
        claude: Mutex::new(ClaudeLimits::default()),
        codex: Mutex::new(LatestLimits::new(UsageProvider::Codex)),
        index: Arc::new(IndexState {
            database: PathBuf::new(),
            progress: Mutex::new(IndexStatus::Idle),
        }),
    });
    let (started, discovering) = mpsc::channel();
    let (resume, blocked) = mpsc::channel();
    let (finished, returned) = mpsc::channel();
    let owned = Arc::clone(&usage);
    let caller = thread::spawn(move || {
        let result = owned.start_index_with(move |_| {
            started.send(()).unwrap();
            blocked.recv().unwrap();
            Ok(Vec::new())
        });
        finished.send(result).unwrap();
    });
    discovering.recv_timeout(Duration::from_secs(5)).unwrap();
    let unlocked = usage.index.progress.try_lock().is_ok();
    let response = returned.recv_timeout(Duration::from_secs(1));
    resume.send(()).unwrap();
    caller.join().unwrap();
    assert!(unlocked, "discovery holds the progress lock");
    assert!(response.unwrap().is_some(), "stats is waiting on discovery");
}
