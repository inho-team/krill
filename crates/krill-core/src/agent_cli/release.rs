//! Latest published versions, read with the system `curl`.

use std::path::Path;
use std::process::Command;
use std::time::Duration;

use krill_protocol::agent_update::UpdateAgent;

use super::{claude_channel, process, triple};

const CLAUDE_RELEASES: &str = "https://downloads.claude.ai/claude-code-releases";
const CODEX_RELEASE: &str = "https://api.github.com/repos/openai/codex/releases/latest";
const AGY_MANIFESTS: &str =
    "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests";
const FETCH_TIMEOUT: Duration = Duration::from_secs(15);
/// GitHub release responses list every asset, so they run to hundreds of KiB.
const BODY_LIMIT: usize = 1024 * 1024;

/// Looks up the version an agent's own updater would install.
///
/// `claude_config` is Claude's configuration directory, which names its update channel.
///
/// # Errors
///
/// Returns a message when the platform has no build, the request fails, or the answer is malformed.
pub fn latest(agent: UpdateAgent, claude_config: &Path) -> Result<String, String> {
    let version = match agent {
        UpdateAgent::Claude => fetch(&format!(
            "{CLAUDE_RELEASES}/{}",
            claude_channel(claude_config)
        ))?
        .trim()
        .to_owned(),
        UpdateAgent::Codex => {
            let tag = json_field(&fetch(CODEX_RELEASE)?, "tag_name")?;
            tag.strip_prefix("rust-v").unwrap_or_default().to_owned()
        }
        UpdateAgent::Antigravity => {
            let platform = agy_platform().ok_or("Antigravity has no build for this platform")?;
            json_field(
                &fetch(&format!("{AGY_MANIFESTS}/{platform}.json"))?,
                "version",
            )?
        }
    };
    triple(&version)
        .map(|_| version.clone())
        .ok_or_else(|| format!("unexpected {} release version {version:?}", agent.command()))
}

fn agy_platform() -> Option<String> {
    let os = match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "windows",
        "linux" => "linux",
        _ => return None,
    };
    let cpu = match std::env::consts::ARCH {
        "x86_64" => "amd64",
        "aarch64" => "arm64",
        _ => return None,
    };
    Some(format!("{os}_{cpu}"))
}

fn json_field(body: &str, field: &str) -> Result<String, String> {
    let value: serde_json::Value = serde_json::from_str(body).map_err(|error| error.to_string())?;
    value
        .get(field)
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| format!("release response lacks {field}"))
}

fn fetch(url: &str) -> Result<String, String> {
    let mut command = Command::new("curl");
    let _command = command.args([
        "-fsSL",
        "--proto",
        "=https",
        "--max-time",
        "10",
        "--max-filesize",
        "1048576",
        "-H",
        "Accept: application/json",
        "--",
        url,
    ]);
    let finished = process::run(command, BODY_LIMIT, FETCH_TIMEOUT, FETCH_TIMEOUT)
        .map_err(|error| format!("cannot run curl: {error}"))?;
    match finished.exit_code {
        Some(0) if !finished.timed_out => Ok(finished.output),
        _ => Err(format!(
            "release lookup failed: {}",
            finished
                .output
                .lines()
                .last()
                .unwrap_or("curl gave no reason")
        )),
    }
}
