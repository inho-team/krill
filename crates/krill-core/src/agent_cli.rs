//! Finding installed agent CLIs, reading their versions, and choosing how to update them.

use std::cmp::Ordering;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use krill_protocol::agent_update::{UpdateAgent, UpdatePlan};

mod process;
mod release;

pub use process::{Finished, run_updater};
pub use release::latest;

/// Marks where the login shell's `PATH` starts, after any profile output.
const PATH_MARK: &str = "__KRILL_PATH__";
/// Longest wait for `--version` or a login shell.
const PROBE_TIMEOUT: Duration = Duration::from_secs(10);
/// First Codex release with `codex update`.
const CODEX_UPDATE_SINCE: [u64; 3] = [0, 126, 0];

/// Finds an agent's executable on a search path.
#[must_use]
pub fn find(agent: UpdateAgent, path: &OsStr) -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd", ".bat", ""]
    } else {
        &[""]
    };
    std::env::split_paths(path)
        .filter(|dir| dir.is_absolute())
        .flat_map(|dir| {
            names
                .iter()
                .map(move |suffix| dir.join(format!("{}{suffix}", agent.command())))
        })
        .find(|candidate| candidate.is_file())
}

/// Runs `<binary> --version` and returns the first `x.y.z` it prints.
///
/// # Errors
///
/// Returns a message when the program cannot run, times out, or prints no version.
pub fn probe_version(binary: &Path, path: &OsStr) -> Result<String, String> {
    let mut command = Command::new(binary);
    let _command = command
        .arg("--version")
        .env("PATH", path)
        .stdin(Stdio::null());
    let output = process::capture(command, PROBE_TIMEOUT).map_err(|error| error.to_string())?;
    parse_version(&String::from_utf8_lossy(&output))
        .ok_or_else(|| format!("{} --version printed no version", binary.display()))
}

/// Returns the first `x.y.z` token in a version banner.
#[must_use]
pub fn parse_version(text: &str) -> Option<String> {
    text.split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .find(|token| triple(token).is_some())
        .map(str::to_owned)
}

fn triple(version: &str) -> Option<[u64; 3]> {
    let mut parts = version.split('.');
    let parsed = [
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
    ];
    parts.next().is_none().then_some(parsed)
}

/// Reports whether `candidate` is a newer `x.y.z` than `current`.
#[must_use]
pub fn newer(candidate: &str, current: &str) -> bool {
    triple(candidate)
        .zip(triple(current))
        .is_some_and(|(candidate, current)| candidate.cmp(&current) == Ordering::Greater)
}

/// Chooses how to update an installed CLI, following orca's rules.
///
/// `real_path` is the executable after resolving symbolic links.
#[must_use]
pub fn plan(agent: UpdateAgent, installed: Option<&str>, real_path: &Path) -> UpdatePlan {
    let path = real_path.to_string_lossy().replace('\\', "/");
    let manual = |command: &str| UpdatePlan::Manual {
        command: command.to_owned(),
    };
    let run = || UpdatePlan::Run {
        args: vec!["update".to_owned()],
    };
    match agent {
        UpdateAgent::Claude if path.contains("/Caskroom/claude-code") => {
            let cask = keg(&path).unwrap_or("claude-code");
            manual(&format!("brew upgrade --cask {cask}"))
        }
        UpdateAgent::Claude
            if path
                .to_ascii_lowercase()
                .contains("/winget/packages/anthropic.claudecode_") =>
        {
            manual("winget upgrade Anthropic.ClaudeCode")
        }
        UpdateAgent::Codex
            if installed
                .and_then(triple)
                .is_none_or(|version| version < CODEX_UPDATE_SINCE) =>
        {
            if path.contains("/node_modules/@openai/codex/") {
                manual("npm install -g @openai/codex@latest")
            } else if keg(&path) == Some("codex") {
                manual("brew upgrade codex")
            } else {
                manual("npm install -g @openai/codex@latest")
            }
        }
        UpdateAgent::Claude | UpdateAgent::Codex | UpdateAgent::Antigravity => run(),
    }
}

/// Name of the Homebrew keg or cask that owns a path.
fn keg(path: &str) -> Option<&str> {
    ["/Cellar/", "/Caskroom/"].iter().find_map(|root| {
        let (_, rest) = path.split_once(root)?;
        rest.split('/').next().filter(|name| !name.is_empty())
    })
}

/// Reads Claude's update channel from its settings, defaulting to `latest`.
#[must_use]
pub fn claude_channel(config_dir: &Path) -> &'static str {
    let settings = std::fs::read_to_string(config_dir.join("settings.json")).unwrap_or_default();
    let value: serde_json::Value =
        serde_json::from_str(settings.trim_start_matches('\u{feff}')).unwrap_or_default();
    match value
        .get("autoUpdatesChannel")
        .and_then(serde_json::Value::as_str)
    {
        Some("stable") => "stable",
        _ => "latest",
    }
}

/// Reads the `PATH` a login shell sets up, for daemons started with a minimal environment.
#[must_use]
pub fn login_path() -> Option<OsString> {
    if cfg!(windows) {
        return std::env::var_os("PATH");
    }
    let shell = std::env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into());
    let mut command = Command::new(shell);
    let _command = command
        .args(["-l", "-c", &format!("printf '{PATH_MARK}%s' \"$PATH\"")])
        .stdin(Stdio::null());
    let output = process::capture(command, PROBE_TIMEOUT).ok()?;
    let text = String::from_utf8_lossy(&output);
    let (_, path) = text.rsplit_once(PATH_MARK)?;
    (!path.is_empty()).then(|| path.trim_end().into())
}

#[cfg(test)]
mod tests;
