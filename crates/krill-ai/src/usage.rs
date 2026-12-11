//! Reading subscription rate limits that agents leave in their session logs.

use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use krill_protocol::usage::{LimitWindow, ProviderLimits, UsageProvider};
use serde_json::Value;

pub mod analytics;

/// Only the end of a rollout is read; token counts are logged after every turn.
const TAIL_BYTES: u64 = 256 * 1024;
/// Recent rollouts searched when the newest one has no limits yet.
const ROLLOUTS: usize = 5;

/// Reads the latest Codex rate limits from the newest session rollouts under `sessions`.
///
/// Returns `None` when no rollout carries limits.
#[must_use]
pub fn codex_limits(sessions: &Path) -> Option<ProviderLimits> {
    newest_rollouts(sessions, ROLLOUTS)
        .into_iter()
        .find_map(|path| rollout_limits(&path).ok().flatten())
}

fn rollout_limits(path: &Path) -> io::Result<Option<ProviderLimits>> {
    let mut file = File::open(path)?;
    let metadata = file.metadata()?;
    let start = metadata.len().saturating_sub(TAIL_BYTES);
    let _position = file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    let _read = file.take(TAIL_BYTES).read_to_end(&mut bytes)?;
    // The tail may start inside a multibyte character or line; that line is skipped.
    let tail = String::from_utf8_lossy(&bytes);
    let observed_ms = metadata
        .modified()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|age| u64::try_from(age.as_millis()).ok());
    Ok(tail
        .lines()
        .rev()
        .filter(|line| line.contains("\"rate_limits\""))
        .find_map(parse_line)
        .map(|mut limits| {
            limits.observed_ms = observed_ms;
            limits
        }))
}

/// Parses one rollout line holding a `token_count` event with rate limits.
#[must_use]
pub fn parse_line(line: &str) -> Option<ProviderLimits> {
    let value: Value = serde_json::from_str(line).ok()?;
    let limits = value.get("payload")?.get("rate_limits")?;
    let mut windows: Vec<LimitWindow> = ["primary", "secondary"]
        .iter()
        .filter_map(|key| codex_window(limits.get(key)?))
        .collect();
    windows.sort_by_key(|window| window.window_minutes);
    if windows.is_empty() {
        return None;
    }
    Some(ProviderLimits {
        provider: UsageProvider::Codex,
        windows,
        plan: limits
            .get("plan_type")
            .and_then(Value::as_str)
            .map(str::to_owned),
        observed_ms: None,
    })
}

fn codex_window(window: &Value) -> Option<LimitWindow> {
    Some(LimitWindow {
        window_minutes: u32::try_from(window.get("window_minutes")?.as_u64()?).ok()?,
        used_percent: window.get("used_percent")?.as_f64()?,
        resets_at: window.get("resets_at").and_then(Value::as_u64),
    })
}

/// Lists up to `count` rollout files, newest first, from the `YYYY/MM/DD` layout.
fn newest_rollouts(sessions: &Path, count: usize) -> Vec<PathBuf> {
    let days = sorted_desc(sessions)
        .into_iter()
        .flat_map(|year| sorted_desc(&year))
        .flat_map(|month| sorted_desc(&month));
    days.flat_map(|day| sorted_desc(&day))
        .filter(|path| path.extension().is_some_and(|ext| ext == "jsonl"))
        .take(count)
        .collect()
}

fn sorted_desc(dir: &Path) -> Vec<PathBuf> {
    let mut entries: Vec<PathBuf> = fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(|entry| Some(entry.ok()?.path()))
                .collect()
        })
        .unwrap_or_default();
    entries.sort_unstable_by(|a, b| b.cmp(a));
    entries
}

#[cfg(test)]
mod tests;
