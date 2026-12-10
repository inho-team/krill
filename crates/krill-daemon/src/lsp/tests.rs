use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use std::{env, fs, thread};

use serde_json::Value;

pub(super) struct Fixture {
    pub(super) root: PathBuf,
}

impl Fixture {
    pub(super) fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let root = env::temp_dir().join(format!("klsp-{}-{id}", std::process::id()));
        fs::create_dir(&root).unwrap();
        Self {
            root: root.canonicalize().unwrap(),
        }
    }

    pub(super) fn argv() -> Vec<String> {
        vec![concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/fake_lsp.py").into()]
    }

    pub(super) fn stderr(&self) -> PathBuf {
        self.root.join("stderr")
    }

    pub(super) fn env(&self, modes: &str) -> Vec<(String, String)> {
        vec![
            ("PATH".into(), env::var("PATH").unwrap()),
            ("FAKE_LSP_MODE".into(), modes.into()),
            (
                "FAKE_LSP_LOG".into(),
                self.root.join("log").to_str().unwrap().into(),
            ),
        ]
    }

    pub(super) fn log(&self) -> Vec<Value> {
        fs::read_to_string(self.root.join("log"))
            .unwrap_or_default()
            .lines()
            .filter_map(|line| serde_json::from_str(line).ok())
            .collect()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _removed = fs::remove_dir_all(&self.root);
    }
}

pub(super) fn until(mut ready: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(8);
    while !ready() {
        assert!(Instant::now() < deadline, "LSP fixture timed out");
        thread::sleep(Duration::from_millis(10));
    }
}

pub(super) fn alive(pid: u32) -> bool {
    use rustix::process::{Pid, test_kill_process};
    test_kill_process(Pid::from_raw(i32::try_from(pid).unwrap()).unwrap()).is_ok()
}
