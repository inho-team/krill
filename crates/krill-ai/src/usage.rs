//! Reading subscription rate limits that agents leave in their session logs.

use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use krill_protocol::usage::{LimitWindow, ProviderLimits, UsageProvider};
use serde_json::Value;

pub mod analytics;

/// Byte cap for each end of a rollout; token counts are logged after every turn.
const TAIL_BYTES: u64 = 256 * 1024;
/// Recent rollouts searched when the newest one has no limits yet.
const ROLLOUTS: usize = 5;

/// Reads the latest Codex rate limits from the newest session rollouts under `sessions`.
///
/// When `not_before_ms` is set, both the rollout and the event must start at or after it.
/// Returns `None` when no recent rollout contains eligible limits.
///
/// # Errors
///
/// Returns an error if recent rollouts cannot be listed or read.
pub fn codex_limits(
    sessions: &Path,
    not_before_ms: Option<u64>,
) -> io::Result<Option<ProviderLimits>> {
    for path in newest_rollouts(sessions, ROLLOUTS)? {
        if let Some(limits) = rollout_limits(&path, not_before_ms)? {
            return Ok(Some(limits));
        }
    }
    Ok(None)
}

fn rollout_limits(path: &Path, not_before_ms: Option<u64>) -> io::Result<Option<ProviderLimits>> {
    let mut file = File::open(path)?;
    let metadata = file.metadata()?;
    if let Some(boundary) = not_before_ms
        && rollout_started_ms(&mut file)? < Some(boundary)
    {
        return Ok(None);
    }
    let start = metadata.len().saturating_sub(TAIL_BYTES);
    let _position = file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    let _read = file.take(TAIL_BYTES).read_to_end(&mut bytes)?;
    // The tail may start inside a multibyte character or line; that line is skipped.
    let tail = String::from_utf8_lossy(&bytes);
    let modified_ms = metadata
        .modified()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|age| u64::try_from(age.as_millis()).ok());
    Ok(tail
        .lines()
        .rev()
        .filter(|line| line.contains("\"rate_limits\""))
        .filter_map(parse_line)
        .find_map(|mut limits| {
            if not_before_ms.is_some_and(|boundary| limits.observed_ms < Some(boundary)) {
                return None;
            }
            limits.observed_ms = limits.observed_ms.or(modified_ms);
            Some(limits)
        }))
}

fn rollout_started_ms(file: &mut File) -> io::Result<Option<u64>> {
    // An already running session may continue logging after the local account changes.
    let mut first = Vec::new();
    let _read = BufReader::new(file.take(TAIL_BYTES)).read_until(b'\n', &mut first)?;
    Ok(serde_json::from_slice(&first)
        .ok()
        .as_ref()
        .and_then(event_ms))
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
        observed_ms: event_ms(&value),
        source: None,
        failure: None,
    })
}

fn event_ms(value: &Value) -> Option<u64> {
    let timestamp = value
        .get("timestamp")?
        .as_str()?
        .parse::<jiff::Timestamp>()
        .ok()?;
    u64::try_from(timestamp.as_millisecond()).ok()
}

fn codex_window(window: &Value) -> Option<LimitWindow> {
    Some(LimitWindow {
        window_minutes: u32::try_from(window.get("window_minutes")?.as_u64()?).ok()?,
        used_percent: window.get("used_percent")?.as_f64()?,
        resets_at: window.get("resets_at").and_then(Value::as_u64),
    })
}

/// Lists up to `count` rollout files, newest first, from the `YYYY/MM/DD` layout.
fn newest_rollouts(sessions: &Path, count: usize) -> io::Result<Vec<PathBuf>> {
    collect_rollouts(sessions, 3, count)
}

fn collect_rollouts(dir: &Path, depth: u8, count: usize) -> io::Result<Vec<PathBuf>> {
    let mut found = Vec::new();
    for path in sorted_desc(dir, depth, count)? {
        if depth == 0 {
            found.push(path);
        } else {
            found.extend(collect_rollouts(&path, depth - 1, count - found.len())?);
        }
        if found.len() == count {
            break;
        }
    }
    Ok(found)
}

fn sorted_desc(dir: &Path, depth: u8, count: usize) -> io::Result<Vec<PathBuf>> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut paths = Vec::new();
    let mut rollouts = BinaryHeap::new();
    for entry in entries {
        let entry = entry?;
        let kind = entry.file_type()?;
        let path = entry.path();
        if depth == 0 && kind.is_file() && path.extension().is_some_and(|ext| ext == "jsonl") {
            rollouts.push(Reverse(path));
            if rollouts.len() > count {
                drop(rollouts.pop());
            }
        } else if depth > 0 && kind.is_dir() && date_component(&path, depth) {
            paths.push(path);
        }
    }
    paths.extend(rollouts.into_iter().map(|Reverse(path)| path));
    paths.sort_unstable_by(|a, b| b.cmp(a));
    Ok(paths)
}

fn date_component(path: &Path, depth: u8) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| {
            name.len() == if depth == 3 { 4 } else { 2 }
                && name.bytes().all(|byte| byte.is_ascii_digit())
        })
}

#[cfg(test)]
mod tests;
