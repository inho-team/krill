//! Keeping the daemon's machine awake while agents work.

use serde::{Deserialize, Serialize};

/// Reads the sleep prevention mode and whether it is currently held.
pub const STATUS: &str = "power.status";
/// Changes the sleep prevention mode.
pub const SET_MODE: &str = "power.set_mode";

/// When the daemon prevents idle system sleep.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PowerMode {
    /// Always while the daemon runs.
    On,
    /// Only while at least one agent reports that it is working.
    #[default]
    Agent,
    /// Never.
    Off,
}

/// Current sleep prevention state of the daemon.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PowerStatus {
    /// Selected mode.
    pub mode: PowerMode,
    /// Whether idle system sleep is prevented right now.
    pub active: bool,
    /// Whether this platform can prevent sleep at all.
    pub supported: bool,
    /// Terminals whose agent counts as working.
    pub working: u32,
    /// Why sleep prevention failed, cleared after acquisition succeeds or the mode is set again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Parameters for [`SET_MODE`].
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SetModeParams {
    /// New mode.
    pub mode: PowerMode,
}
