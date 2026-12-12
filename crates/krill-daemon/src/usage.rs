//! Latest subscription rate limits of each provider.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::thread;
use std::time::{Duration, Instant};

use krill_ai::usage::analytics::{Analytics, Source};
use krill_protocol::usage::{
    IndexProgress, LimitsResult, ReportParams, StatsParams, StatsResult, UsageProvider,
};

use crate::runtime::{Runtime, diagnostic, now_ms};

mod limits;

use limits::{LatestLimits, report_runtime};

/// Holds limits reported by sessions; Codex limits are read from its logs on request.
pub(crate) struct Usage {
    runtime: Weak<Runtime>,
    claude: Mutex<ClaudeLimits>,
    codex: Mutex<LatestLimits>,
    index: Arc<IndexState>,
}

struct ClaudeLimits {
    configured: Option<PathBuf>,
    latest: LatestLimits,
}

impl Default for ClaudeLimits {
    fn default() -> Self {
        Self {
            configured: None,
            latest: LatestLimits::new(UsageProvider::Claude),
        }
    }
}

/// Location and progress of the rebuildable usage index.
struct IndexState {
    database: PathBuf,
    progress: Mutex<IndexStatus>,
}

enum IndexStatus {
    Idle,
    Running(IndexProgress),
    Finished,
    Settled(Instant),
}

const INDEX_RECHECK: Duration = Duration::from_secs(1);

impl Usage {
    pub(crate) fn new(runtime: &Arc<Runtime>, database: PathBuf) -> Self {
        Self {
            runtime: Arc::downgrade(runtime),
            claude: Mutex::new(ClaudeLimits::default()),
            codex: Mutex::new(LatestLimits::new(UsageProvider::Codex)),
            index: Arc::new(IndexState {
                database,
                progress: Mutex::new(IndexStatus::Idle),
            }),
        }
    }

    /// Starts an index pass if none is running and returns what is indexed so far.
    ///
    /// # Errors
    ///
    /// Returns a message for an invalid query or an unreadable index.
    pub(crate) fn stats(&self, params: &StatsParams) -> Result<StatsResult, String> {
        let analytics = Analytics::open(&self.index.database).map_err(|error| error.to_string())?;
        let indexing = self.start_index();
        let offset = i64::from(params.utc_offset_minutes) * 60_000;
        let now = i64::try_from(now_ms()).unwrap_or(i64::MAX);
        let today = (now + offset).div_euclid(86_400_000);
        Ok(StatsResult {
            rows: analytics.query(params, today)?,
            indexing,
        })
    }

    fn start_index(&self) -> Option<IndexProgress> {
        self.start_index_with(IndexState::stale)
    }

    fn start_index_with(
        &self,
        discover: impl FnOnce(&IndexState) -> Result<Vec<Source>, String> + Send + 'static,
    ) -> Option<IndexProgress> {
        let mut progress = self
            .index
            .progress
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        match *progress {
            IndexStatus::Running(active) => return Some(active),
            IndexStatus::Finished => {
                *progress = IndexStatus::Settled(Instant::now());
                return None;
            }
            IndexStatus::Settled(at) if at.elapsed() < INDEX_RECHECK => return None,
            IndexStatus::Idle | IndexStatus::Settled(_) => {}
        }
        let started = IndexProgress { done: 0, total: 0 };
        *progress = IndexStatus::Running(started);
        drop(progress);

        let state = Arc::clone(&self.index);
        let runtime = self.runtime.clone();
        let spawned = thread::Builder::new()
            .name("core-usage-index".into())
            .spawn(move || {
                let result = discover(&state).and_then(|changed| state.run(&changed));
                if let Err(error) = result {
                    diagnostic(format_args!("cannot index usage logs: {error}"));
                }
                state.settle();
                if let Some(runtime) = runtime.upgrade() {
                    runtime.usage_indexed();
                }
            });
        if let Err(error) = spawned {
            self.index.settle();
            diagnostic(format_args!("cannot start usage index: {error}"));
            return None;
        }
        Some(started)
    }

    /// Returns the latest known limits of every provider.
    pub(crate) fn limits(&self) -> LimitsResult {
        let claude = {
            let mut claude = self.claude.lock().unwrap_or_else(PoisonError::into_inner);
            let config = claude.configured.clone().unwrap_or_else(claude_home);
            claude.latest.claude(&config)
        };
        let codex = self
            .codex
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .codex(&codex_home());
        LimitsResult {
            providers: vec![claude, codex],
        }
    }

    /// Records limits reported by a Claude session and announces a change.
    ///
    /// Returns `false` for providers whose limits are read elsewhere.
    pub(crate) fn report(&self, report: ReportParams) -> bool {
        if report.provider != UsageProvider::Claude {
            return false;
        }
        let changed = {
            let mut claude = self.claude.lock().unwrap_or_else(PoisonError::into_inner);
            claude.configured = report_runtime(report.runtime.as_deref());
            let config = claude.configured.clone().unwrap_or_else(claude_home);
            claude.latest.report(&config, report)
        };
        if changed && let Some(runtime) = self.runtime.upgrade() {
            runtime.usage_changed(UsageProvider::Claude);
        }
        true
    }
}

fn codex_home() -> PathBuf {
    std::env::var_os("CODEX_HOME")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|home| home.join(".codex")))
        .unwrap_or_default()
}

impl IndexState {
    fn stale(&self) -> Result<Vec<Source>, String> {
        let analytics = Analytics::open(&self.database).map_err(|error| error.to_string())?;
        let sources = Analytics::sources(
            &claude_home().join("projects"),
            &codex_home().join("sessions"),
        );
        analytics.stale(sources).map_err(|error| error.to_string())
    }

    fn run(&self, stale: &[Source]) -> Result<(), String> {
        if stale.is_empty() {
            return Ok(());
        }
        self.set(0, stale.len());
        let mut analytics = Analytics::open(&self.database).map_err(|error| error.to_string())?;
        for (done, source) in stale.iter().enumerate() {
            if let Err(error) = analytics.index(source) {
                diagnostic(format_args!(
                    "cannot index {}: {error}",
                    source.path.display()
                ));
            }
            self.set(done + 1, stale.len());
        }
        Ok(())
    }

    fn set(&self, done: usize, total: usize) {
        let count = |value: usize| u32::try_from(value).unwrap_or(u32::MAX);
        *self.progress.lock().unwrap_or_else(PoisonError::into_inner) =
            IndexStatus::Running(IndexProgress {
                done: count(done),
                total: count(total),
            });
    }

    fn settle(&self) {
        // Polling clients must see completion before another discovery can be started.
        *self.progress.lock().unwrap_or_else(PoisonError::into_inner) = IndexStatus::Finished;
    }
}

fn claude_home() -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|home| home.join(".claude")))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests;
