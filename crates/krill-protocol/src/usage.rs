//! Subscription rate limits reported by agent sessions.

use serde::{Deserialize, Serialize};

/// Returns the latest known rate limits of every provider.
pub const LIMITS: &str = "usage.limits";
/// Records rate limits observed by an agent session.
pub const REPORT: &str = "usage.report";

/// Subscription whose limits are tracked.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum UsageProvider {
    /// Claude subscription, reported through Claude Code's status line.
    Claude,
    /// `ChatGPT` subscription, read from Codex session logs.
    Codex,
}

impl UsageProvider {
    /// Every provider in display order.
    pub const ALL: [Self; 2] = [Self::Claude, Self::Codex];
}

/// Usage of one rolling limit window.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct LimitWindow {
    /// Window length in minutes, such as 300 for five hours or 10080 for a week.
    pub window_minutes: u32,
    /// Share of the window already used, from 0 to 100.
    pub used_percent: f64,
    /// Unix time in seconds at which the window resets, if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resets_at: Option<u64>,
}

/// Latest known limits of one provider.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct ProviderLimits {
    /// Which subscription this describes.
    pub provider: UsageProvider,
    /// Limit windows, shortest first; empty when nothing was observed.
    pub windows: Vec<LimitWindow>,
    /// Plan name, when the provider reports it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<String>,
    /// Unix time in milliseconds at which the values were observed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub observed_ms: Option<u64>,
}

/// Result of [`LIMITS`].
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct LimitsResult {
    /// One entry per provider, in [`UsageProvider::ALL`] order.
    pub providers: Vec<ProviderLimits>,
}

/// Parameters for [`REPORT`].
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct ReportParams {
    /// Provider whose limits were observed.
    pub provider: UsageProvider,
    /// Observed windows.
    pub windows: Vec<LimitWindow>,
    /// Plan name, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<String>,
}
