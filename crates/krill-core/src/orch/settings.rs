//! Orchestration policy loaded from the shared user configuration.

use std::io;
use std::path::Path;

use serde::Deserialize;

use super::dispatches::Policy;

/// Limits used when verifying a worker report.
#[derive(Deserialize)]
#[serde(default)]
pub struct OrchSettings {
    /// Maximum number of checks running at the same time.
    pub max_parallel_checks: usize,
    /// Number of failed events that triggers handover.
    pub handover_after: u32,
}

impl Default for OrchSettings {
    fn default() -> Self {
        Self {
            max_parallel_checks: 2,
            handover_after: 2,
        }
    }
}

impl OrchSettings {
    /// Returns the failure policy for this configuration.
    pub fn policy(&self) -> Policy {
        Policy {
            handover_after: self.handover_after,
        }
    }
}

#[derive(Deserialize)]
struct Config {
    #[serde(default)]
    orch: OrchSettings,
}

/// Reads the `[orch]` table from `config.toml`, using defaults for missing or zero limits.
///
/// # Errors
///
/// Returns an error if the file cannot be read or the configuration is invalid.
pub fn load(home: &Path) -> io::Result<OrchSettings> {
    let text = match std::fs::read_to_string(home.join("config.toml")) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(OrchSettings::default()),
        Err(error) => return Err(error),
    };
    let Config { mut orch } =
        toml::from_str(&text).map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    let defaults = OrchSettings::default();
    if orch.max_parallel_checks == 0 {
        orch.max_parallel_checks = defaults.max_parallel_checks;
    }
    if orch.handover_after == 0 {
        orch.handover_after = defaults.handover_after;
    }
    Ok(orch)
}
