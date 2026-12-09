//! Latest subscription rate limits of each provider.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError, Weak};

use krill_core::usage::codex_limits;
use krill_protocol::usage::{LimitsResult, ProviderLimits, ReportParams, UsageProvider};

use crate::runtime::{Runtime, now_ms};

/// Holds limits reported by sessions; Codex limits are read from its logs on request.
pub(crate) struct Usage {
    runtime: Weak<Runtime>,
    claude: Mutex<Option<ProviderLimits>>,
}

impl Usage {
    pub(crate) fn new(runtime: &Arc<Runtime>) -> Self {
        Self {
            runtime: Arc::downgrade(runtime),
            claude: Mutex::new(None),
        }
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
