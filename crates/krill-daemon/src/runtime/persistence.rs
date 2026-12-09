// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/runtime/persistence.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/paths.rs, Apache-2.0.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use krill_protocol::power::PowerMode;
use krill_protocol::size::SizePolicy;
use serde::{Deserialize, Serialize};

use super::terminals::Record;
use super::{Shared, TermId, diagnostic};

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Saved {
    pub(super) next_id: u32,
    pub(super) generation: u64,
    pub(super) terminals: BTreeMap<TermId, Record>,
    #[serde(default)]
    pub(super) default_size_policy: SizePolicy,
    #[serde(default)]
    pub(super) power_mode: PowerMode,
}

impl Saved {
    pub(super) fn load(path: &Path) -> io::Result<Self> {
        match fs::read(path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(io::Error::other),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Self {
                next_id: 1,
                generation: 0,
                terminals: BTreeMap::new(),
                default_size_policy: SizePolicy::DEFAULT,
                power_mode: PowerMode::default(),
            }),
            Err(error) => Err(error),
        }
    }

    pub(super) fn save(&self, path: &Path) -> io::Result<()> {
        let tmp = path.with_extension("tmp");
        match fs::remove_file(&tmp) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
        let mut file = crate::platform::private_file(&tmp)?;
        serde_json::to_writer(&mut file, self).map_err(io::Error::other)?;
        file.flush()?;
        file.sync_all()?;
        fs::rename(tmp, path)?;
        let directory = path
            .parent()
            .filter(|dir| !dir.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        File::open(directory)?.sync_all()
    }
}

const SAVE_DELAY: Duration = Duration::from_millis(200);

#[derive(Default)]
pub(super) struct SaveQueue {
    pending: Mutex<PendingSave>,
    changed: Condvar,
}

#[derive(Default)]
struct PendingSave {
    dirty_since: Option<Instant>,
    flushes: Vec<Sender<io::Result<()>>>,
    stopped: bool,
}

impl SaveQueue {
    pub(super) fn dirty(&self) {
        let mut pending = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
        let _since = pending.dirty_since.get_or_insert_with(Instant::now);
        self.changed.notify_one();
    }

    pub(super) fn flush(&self) -> io::Result<()> {
        let (reply, result) = mpsc::channel();
        {
            let mut pending = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
            if pending.stopped {
                return Err(io::Error::other("session writer stopped"));
            }
            pending.flushes.push(reply);
            self.changed.notify_one();
        }
        result.recv().map_err(io::Error::other)?
    }

    pub(super) fn stop(&self) {
        let mut pending = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
        pending.stopped = true;
        pending.flushes.clear();
        self.changed.notify_one();
    }

    fn next(&self) -> Option<Vec<Sender<io::Result<()>>>> {
        let mut pending = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
        loop {
            if pending.stopped {
                return None;
            }
            let wait = pending
                .dirty_since
                .map(|since| SAVE_DELAY.saturating_sub(since.elapsed()));
            if !pending.flushes.is_empty() || wait == Some(Duration::ZERO) {
                pending.dirty_since = None;
                return Some(std::mem::take(&mut pending.flushes));
            }
            pending = match wait {
                Some(wait) => {
                    self.changed
                        .wait_timeout(pending, wait)
                        .unwrap_or_else(PoisonError::into_inner)
                        .0
                }
                None => self
                    .changed
                    .wait(pending)
                    .unwrap_or_else(PoisonError::into_inner),
            };
        }
    }
}

pub(super) fn start(shared: &Arc<Shared>) -> io::Result<JoinHandle<()>> {
    let shared = Arc::clone(shared);
    thread::Builder::new()
        .name("core-save-state".into())
        .spawn(move || {
            let mut failed = false;
            while let Some(flushes) = shared.saver.next() {
                let snapshot = shared.lock().saved.clone();
                let result = snapshot.save(&shared.paths.state_file);
                if !failed && let Err(error) = &result {
                    diagnostic(format_args!("cannot save session state: {error}"));
                }
                failed = result.is_err();
                if failed {
                    shared.saver.dirty();
                }
                for reply in flushes {
                    let outcome = result
                        .as_ref()
                        .map_err(|error| io::Error::new(error.kind(), error.to_string()))
                        .copied();
                    drop(reply.send(outcome));
                }
            }
        })
}
