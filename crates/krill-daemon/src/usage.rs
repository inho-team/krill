//! Latest subscription rate limits of each provider.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::thread;

use krill_core::usage::analytics::{Analytics, Source};
use krill_core::usage::codex_limits;
use krill_protocol::usage::{
    IndexProgress, LimitsResult, ProviderLimits, ReportParams, StatsParams, StatsResult,
    UsageProvider,
};

use crate::runtime::{Runtime, diagnostic, now_ms};

/// Holds limits reported by sessions; Codex limits are read from its logs on request.
pub(crate) struct Usage {
    runtime: Weak<Runtime>,
    claude: Mutex<Option<ProviderLimits>>,
    index: Arc<IndexState>,
}

/// Location and progress of the rebuildable usage index.
struct IndexState {
    database: PathBuf,
    progress: Mutex<Option<IndexProgress>>,
}

impl Usage {
    pub(crate) fn new(runtime: &Arc<Runtime>, database: PathBuf) -> Self {
        Self {
            runtime: Arc::downgrade(runtime),
            claude: Mutex::new(None),
            index: Arc::new(IndexState {
                database,
                progress: Mutex::new(None),
            }),
        }
    }

    /// Starts an index pass if none is running and returns what is indexed so far.
    ///
    /// # Errors
    ///
    /// Returns a message for an invalid query or an unreadable index.
    pub(crate) fn stats(&self, params: &StatsParams) -> Result<StatsResult, String> {
        let indexing = self.start_index();
        let analytics = Analytics::open(&self.index.database).map_err(|error| error.to_string())?;
        let offset = i64::from(params.utc_offset_minutes) * 60_000;
        let now = i64::try_from(now_ms()).unwrap_or(i64::MAX);
        let today = (now + offset).div_euclid(86_400_000);
        Ok(StatsResult {
            rows: analytics.query(params, today)?,
            indexing,
        })
    }

    fn start_index(&self) -> Option<IndexProgress> {
        let mut progress = self
            .index
            .progress
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if progress.is_some() {
            return *progress;
        }
        // Only a pass with new content starts a thread, so repeated queries settle.
        let changed = match self.index.stale() {
            Ok(changed) if !changed.is_empty() => changed,
            Ok(_) => return None,
            Err(error) => {
                diagnostic(format_args!("cannot list usage logs: {error}"));
                return None;
            }
        };
        let started = IndexProgress {
            done: 0,
            total: u32::try_from(changed.len()).unwrap_or(u32::MAX),
        };
        *progress = Some(started);
        drop(progress);
        let state = Arc::clone(&self.index);
        let runtime = self.runtime.clone();
        let spawned = thread::Builder::new()
            .name("core-usage-index".into())
            .spawn(move || {
                if let Err(error) = state.run(&changed) {
                    diagnostic(format_args!("cannot index usage logs: {error}"));
                }
                *state
                    .progress
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner) = None;
                if let Some(runtime) = runtime.upgrade() {
                    runtime.usage_indexed();
                }
            });
        if spawned.is_err() {
            *self
                .index
                .progress
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = None;
            return None;
        }
        Some(started)
    }

    /// Returns the latest known limits of every provider.
    pub(crate) fn limits(&self) -> LimitsResult {
        let claude = self
            .claude
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
            .unwrap_or_else(|| empty(UsageProvider::Claude));
        let codex = codex_limits(&codex_home().join("sessions"))
            .unwrap_or_else(|| empty(UsageProvider::Codex));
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
        let mut windows = report.windows;
        windows.sort_by_key(|window| window.window_minutes);
        let changed = {
            let mut claude = self.claude.lock().unwrap_or_else(PoisonError::into_inner);
            let changed = claude
                .as_ref()
                .is_none_or(|old| old.windows != windows || old.plan != report.plan);
            *claude = Some(ProviderLimits {
                provider: UsageProvider::Claude,
                windows,
                plan: report.plan,
                observed_ms: Some(now_ms()),
            });
            changed
        };
        if changed && let Some(runtime) = self.runtime.upgrade() {
            runtime.usage_changed(UsageProvider::Claude);
        }
        true
    }
}

fn empty(provider: UsageProvider) -> ProviderLimits {
    ProviderLimits {
        provider,
        windows: Vec::new(),
        plan: None,
        observed_ms: None,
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
        *self.progress.lock().unwrap_or_else(PoisonError::into_inner) = Some(IndexProgress {
            done: count(done),
            total: count(total),
        });
    }
}

fn claude_home() -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|home| home.join(".claude")))
        .unwrap_or_default()
}
