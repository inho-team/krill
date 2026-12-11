//! Checking and running the self-updaters of installed agent CLIs.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// Reports installed and latest versions of every supported agent CLI.
pub const CHECK: &str = "agents.update.check";
/// Starts one agent CLI's own updater in the background.
pub const RUN: &str = "agents.update.run";

/// Error code: the agent CLI is not on the search path.
pub const NOT_INSTALLED: &str = "not_installed";
/// Error code: a package manager owns the install; `next` names the command to run.
pub const MANUAL_UPDATE: &str = "manual_update";
/// Error code: an update of the same agent is already running.
pub const UPDATE_RUNNING: &str = "update_running";

/// Agent CLI whose updates krill manages.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateAgent {
    /// Claude Code (`claude`).
    Claude,
    /// Codex (`codex`).
    Codex,
    /// Antigravity (`agy`).
    Antigravity,
}

impl UpdateAgent {
    /// Every supported agent in display order.
    pub const ALL: [Self; 3] = [Self::Claude, Self::Codex, Self::Antigravity];

    /// Executable name looked up on `PATH`.
    #[must_use]
    pub const fn command(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::Antigravity => "agy",
        }
    }
}

/// How an installed CLI is brought up to date.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum UpdatePlan {
    /// The daemon runs the CLI with these arguments.
    Run {
        /// Arguments passed to the found executable.
        args: Vec<String>,
    },
    /// The user runs this command, because a package manager owns the install.
    Manual {
        /// Command to run in a shell.
        command: String,
    },
}

/// Result of the most recent update run of one agent.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RunOutcome {
    /// Version before the run, when it could be read.
    pub before: Option<String>,
    /// Version after the run, when it could be read.
    pub after: Option<String>,
    /// Latest published target selected before starting the updater.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    /// Why the installed executable could not be verified against the target.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verification_error: Option<String>,
    /// Whether a successful install advanced the executable to the expected target.
    pub updated: bool,
    /// Exit code of the updater, if it exited normally.
    pub exit_code: Option<i32>,
    /// Whether the updater was stopped for running too long or staying silent.
    pub timed_out: bool,
    /// Last 64 KiB of combined standard output and error.
    pub output: String,
    /// Unix time in milliseconds at which the run finished.
    pub finished_ms: u64,
}

/// Installation and update state of one agent CLI.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct AgentCli {
    /// Which agent this describes.
    pub agent: UpdateAgent,
    /// Executable found on `PATH`, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub binary: Option<PathBuf>,
    /// Installed version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installed: Option<String>,
    /// Latest published version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub latest: Option<String>,
    /// Whether the latest version is newer than the installed one.
    pub update_available: bool,
    /// How to update, when the CLI is installed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<UpdatePlan>,
    /// Whether an update run is in progress.
    pub running: bool,
    /// Most recent finished run since the daemon started.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run: Option<RunOutcome>,
    /// Why a version or release lookup failed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Parameters for [`CHECK`].
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct CheckParams {
    /// Search path to use instead of the daemon's login shell `PATH`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

/// Result of [`CHECK`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct CheckResult {
    /// One entry per supported agent, in [`UpdateAgent::ALL`] order.
    pub agents: Vec<AgentCli>,
}

/// Parameters for [`RUN`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RunParams {
    /// Agent to update.
    pub agent: UpdateAgent,
    /// Search path to use instead of the daemon's login shell `PATH`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}
