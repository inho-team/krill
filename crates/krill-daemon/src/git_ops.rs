//! Serialized Git writes, retry tokens, and background git jobs.

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::thread;

use krill_core::git::{self, GitError};
use krill_protocol::errors::{GIT_BUSY, NOT_A_REPOSITORY};
use krill_protocol::git::{GitJob, JobKind, JobOutcome, JobStarted};
use serde_json::Value;

use crate::runtime::{DomainEvent, Runtime};

/// Retry tokens remembered per repository.
const REPLIES: usize = 32;
/// Finished and running jobs kept for `git.job`.
const JOBS: usize = 16;

/// A failed Git request: a stable code and Git's reason.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct Failure {
    /// Error code such as `git_failed` or `git_busy`.
    pub(crate) code: String,
    /// Human-readable reason.
    pub(crate) message: String,
}

impl From<GitError> for Failure {
    fn from(error: GitError) -> Self {
        Self {
            code: error.code().to_owned(),
            message: error.to_string(),
        }
    }
}

fn failure(code: &str) -> Failure {
    Failure {
        code: code.to_owned(),
        message: code.to_owned(),
    }
}

type Reply = Result<Value, Failure>;

/// Git write coordination shared by every connection.
pub(crate) struct GitOps {
    inner: Arc<Inner>,
}

struct Inner {
    runtime: Weak<Runtime>,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    /// Common Git directories with a write in progress.
    locked: BTreeSet<PathBuf>,
    replies: BTreeMap<PathBuf, VecDeque<(String, Reply)>>,
    jobs: VecDeque<GitJob>,
    next_job: u64,
}

/// A repository a write runs against.
struct Target {
    key: PathBuf,
    root: PathBuf,
}

impl GitOps {
    pub(crate) fn new(runtime: &Arc<Runtime>) -> Self {
        Self {
            inner: Arc::new(Inner {
                runtime: Arc::downgrade(runtime),
                state: Mutex::default(),
            }),
        }
    }

    /// Runs `op` while holding the repository's write lock, replaying a repeated `request_id`.
    pub(crate) fn write(
        &self,
        path: &Path,
        request_id: Option<&str>,
        op: impl FnOnce(&Path) -> Result<Value, GitError>,
    ) -> Reply {
        let target = target(path)?;
        {
            let mut state = self.inner.lock();
            if let Some(reply) = state.cached(&target.key, request_id) {
                return reply;
            }
            if !state.locked.insert(target.key.clone()) {
                return Err(failure(GIT_BUSY));
            }
        }
        let reply = op(&target.root).map_err(Failure::from);
        let mut state = self.inner.lock();
        let _unlocked = state.locked.remove(&target.key);
        state.remember(&target.key, request_id, &reply);
        drop(state);
        self.inner.changed(&target.root);
        reply
    }

    /// Starts `op` on a thread holding the repository's write lock and returns its job number.
    ///
    /// `check` runs under the lock before the job exists; its failure is returned directly.
    pub(crate) fn start_job(
        &self,
        path: &Path,
        request_id: Option<&str>,
        kind: JobKind,
        check: impl FnOnce(&Path) -> Result<(), GitError>,
        op: impl FnOnce(&Path) -> Result<JobOutcome, GitError> + Send + 'static,
    ) -> Reply {
        let target = target(path)?;
        {
            let mut state = self.inner.lock();
            if let Some(reply) = state.cached(&target.key, request_id) {
                return reply;
            }
            if !state.locked.insert(target.key.clone()) {
                return Err(failure(GIT_BUSY));
            }
        }
        if let Err(error) = check(&target.root) {
            let _unlocked = self.inner.lock().locked.remove(&target.key);
            return Err(error.into());
        }
        let job = {
            let mut state = self.inner.lock();
            state.next_job += 1;
            let job = state.next_job;
            if state.jobs.len() == JOBS {
                let _oldest = state.jobs.pop_front();
            }
            state.jobs.push_back(GitJob {
                job,
                root: target.root.to_string_lossy().into_owned(),
                kind,
                running: true,
                outcome: None,
            });
            let reply = serde_json::to_value(JobStarted { job }).map_err(|error| Failure {
                code: krill_protocol::errors::GIT_FAILED.to_owned(),
                message: error.to_string(),
            });
            state.remember(&target.key, request_id, &reply);
            job
        };
        let inner = Arc::clone(&self.inner);
        let root = target.root.clone();
        let key = target.key.clone();
        let spawned = thread::Builder::new()
            .name("git-job".into())
            .spawn(move || {
                let outcome = op(&root).unwrap_or_else(|error| JobOutcome::Failed {
                    code: error.code().to_owned(),
                    message: error.to_string(),
                });
                inner.finish(job, &key, &root, outcome);
            });
        if let Err(error) = spawned {
            let outcome = JobOutcome::Failed {
                code: krill_protocol::errors::GIT_FAILED.to_owned(),
                message: error.to_string(),
            };
            self.inner.finish(job, &target.key, &target.root, outcome);
        }
        serde_json::to_value(JobStarted { job }).map_err(|error| Failure {
            code: krill_protocol::errors::GIT_FAILED.to_owned(),
            message: error.to_string(),
        })
    }

    /// Returns a recent job.
    pub(crate) fn job(&self, job: u64) -> Option<GitJob> {
        self.inner
            .lock()
            .jobs
            .iter()
            .find(|entry| entry.job == job)
            .cloned()
    }
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn finish(&self, job: u64, key: &Path, root: &Path, outcome: JobOutcome) {
        let mut state = self.lock();
        let _unlocked = state.locked.remove(key);
        if let Some(entry) = state.jobs.iter_mut().find(|entry| entry.job == job) {
            entry.running = false;
            entry.outcome = Some(outcome);
        }
        drop(state);
        if let Some(runtime) = self.runtime.upgrade() {
            let root = root.to_string_lossy().into_owned();
            runtime.publish_domain(DomainEvent::GitJob {
                job,
                root: root.clone(),
            });
            runtime.publish_domain(DomainEvent::Git { root });
        }
    }

    fn changed(&self, root: &Path) {
        if let Some(runtime) = self.runtime.upgrade() {
            runtime.publish_domain(DomainEvent::Git {
                root: root.to_string_lossy().into_owned(),
            });
        }
    }
}

impl State {
    fn cached(&self, key: &Path, request_id: Option<&str>) -> Option<Reply> {
        let id = request_id?;
        self.replies
            .get(key)?
            .iter()
            .find(|(seen, _)| seen == id)
            .map(|(_, reply)| reply.clone())
    }

    fn remember(&mut self, key: &Path, request_id: Option<&str>, reply: &Reply) {
        let Some(id) = request_id else {
            return;
        };
        let replies = self.replies.entry(key.to_path_buf()).or_default();
        if replies.len() == REPLIES {
            let _oldest = replies.pop_front();
        }
        replies.push_back((id.to_owned(), reply.clone()));
    }
}

fn target(path: &Path) -> Result<Target, Failure> {
    let outside = |_| failure(NOT_A_REPOSITORY);
    // Git's own spelling of the root, as `git.status` reports it, so event roots match.
    let root = git::toplevel(path).map_err(outside)?;
    let key = git::common_dir(&root).map_err(outside)?;
    Ok(Target { key, root })
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::process::Command;

    use super::*;

    fn git(dir: &Path, args: &[&str]) {
        let status = Command::new("git")
            .args(args)
            .current_dir(dir)
            .status()
            .unwrap();
        assert!(status.success(), "git {args:?}");
    }

    // Event roots come from `target`; a client matches them against `git.status`,
    // so the two must be spelled the same on every platform (Windows included).
    #[test]
    fn target_root_matches_status_root() {
        let dir = std::env::temp_dir().join(format!("krill-git-ops-root-{}", std::process::id()));
        drop(fs::remove_dir_all(&dir));
        let sub = dir.join("sub dir");
        fs::create_dir_all(&sub).unwrap();
        git(&dir, &["init", "--quiet"]);
        let target = target(&sub).unwrap();
        let status = git::status(&sub).unwrap();
        assert_eq!(target.root.to_string_lossy(), status.root);
        fs::remove_dir_all(&dir).unwrap();
    }
}
