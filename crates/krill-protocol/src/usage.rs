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

/// Mechanism used to observe a provider's limits.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LimitSourceKind {
    /// Claude Code's status line hook.
    ClaudeHook,
    /// A local Codex rollout event.
    CodexLocalLog,
}

/// Identity of the runtime and subscription being observed.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LimitSource {
    /// Mechanism that observed the limits.
    pub kind: LimitSourceKind,
    /// Runtime configuration directory on the daemon host, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    /// Local provider account identifier, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_id: Option<String>,
}

/// Why a limit read could not provide a current observation.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LimitFailure {
    /// No report has arrived from this Claude runtime and account.
    NoReport,
    /// The latest Claude hook input did not contain limit windows.
    ReportUnavailable,
    /// Recent Codex logs do not contain usable limits for this source.
    NoLogLimits,
    /// A recent Codex log or its directory could not be read.
    LogUnreadable,
    /// The runtime's local account information could not be read.
    SourceUnreadable,
    /// Every window in the last observation has expired.
    Expired,
}

/// Latest known limits of one provider.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct ProviderLimits {
    /// Which subscription this describes.
    pub provider: UsageProvider,
    /// Unexpired limit windows from the last successful observation, shortest first.
    pub windows: Vec<LimitWindow>,
    /// Plan name, when the provider reports it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<String>,
    /// Unix time in milliseconds of the last successful observation for this source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub observed_ms: Option<u64>,
    /// Source of the observation or the most recent attempted read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<LimitSource>,
    /// Current failure, which can accompany unexpired windows from the same source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failure: Option<LimitFailure>,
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
    /// Absolute Claude configuration directory; omission uses the daemon's default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    /// The hook received input without usable limit windows.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unavailable: bool,
}

/// Aggregates token, tool, or hook usage indexed from session logs.
pub const STATS: &str = "usage.stats";

/// What [`STATS`] aggregates.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StatsKind {
    /// Tokens per response.
    #[default]
    Tokens,
    /// Tool calls and how long their results took.
    Tools,
    /// Claude Code hook runs and their durations.
    Hooks,
}

/// How [`STATS`] groups rows.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StatsBy {
    /// Working directory recorded by the session.
    #[default]
    Project,
    /// Main working tree of the repository containing the project, merging its worktrees.
    Repo,
    /// Model name; tokens only.
    Model,
    /// Agent CLI; tokens and tools only.
    Agent,
    /// Session identifier; tokens only.
    Session,
    /// Calendar day in the requested time zone.
    Day,
    /// Tool name; tools only.
    Tool,
    /// Hook name; hooks only.
    Hook,
    /// Hook event; hooks only.
    Event,
}

/// Parameters for [`STATS`].
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct StatsParams {
    /// What to aggregate.
    #[serde(default)]
    pub kind: StatsKind,
    /// Grouping key.
    #[serde(default)]
    pub by: StatsBy,
    /// Days ending at `until` to include when `since` is absent; defaults to 30.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub days: Option<u32>,
    /// First day, `YYYY-MM-DD`, inclusive; defaults to `days` days ending at `until`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub since: Option<String>,
    /// Last day, `YYYY-MM-DD`, inclusive; defaults to today.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub until: Option<String>,
    /// Offset from UTC used for day boundaries, in minutes.
    #[serde(default)]
    pub utc_offset_minutes: i32,
    /// Only this agent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<UsageProvider>,
    /// Only projects whose path contains this text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    /// Most rows returned; defaults to 20.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
}

/// One aggregated row; only the fields of the requested kind are present.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct StatsRow {
    /// Group value, such as a project path or model name.
    pub key: String,
    /// Uncached input tokens.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<u64>,
    /// Tokens written to the prompt cache.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_write: Option<u64>,
    /// Tokens read from the prompt cache.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_read: Option<u64>,
    /// Output tokens, including reasoning.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<u64>,
    /// Reasoning tokens reported separately, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<u64>,
    /// Model responses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub responses: Option<u64>,
    /// Tool calls or hook runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calls: Option<u64>,
    /// Failed tool calls or hook runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failures: Option<u64>,
    /// Total time in milliseconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_ms: Option<u64>,
    /// Longest single run in milliseconds; hooks only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_ms: Option<u64>,
}

/// Progress of a running index pass.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct IndexProgress {
    /// Files processed so far.
    pub done: u32,
    /// Files with new content when the pass started; zero while discovering sources.
    pub total: u32,
}

/// Result of [`STATS`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct StatsResult {
    /// Rows ordered by size, or by day for [`StatsBy::Day`].
    pub rows: Vec<StatsRow>,
    /// Present while logs are still being indexed; rows may then be incomplete.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub indexing: Option<IndexProgress>,
}
