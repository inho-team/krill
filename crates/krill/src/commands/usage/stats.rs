//! `krill usage stats`: usage aggregated from session logs by the daemon.

use std::io::Write;
use std::process::Command;
use std::thread;
use std::time::Duration;

use clap::{Args, ValueEnum};
use krill_client::Client;
use krill_protocol::usage::{
    STATS, StatsBy, StatsKind, StatsParams, StatsResult, StatsRow, UsageProvider,
};

use crate::commands::{Error, options};
use crate::output;

const POLL: Duration = Duration::from_secs(1);
const STATS_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Args)]
pub(in crate::commands) struct Stats {
    #[arg(
        long,
        value_enum,
        default_value = "tokens",
        help = "집계할 대상입니다."
    )]
    kind: Kind,
    #[arg(
        long,
        value_enum,
        help = "묶을 기준입니다. repo는 worktree를 원래 저장소로 합칩니다. 기본값은 토큰 project, 도구 tool, 훅 hook입니다."
    )]
    by: Option<By>,
    #[arg(
        long,
        default_value_t = 30,
        conflicts_with = "since",
        help = "오늘까지 최근 며칠을 봅니다."
    )]
    days: u32,
    #[arg(long, help = "시작 날짜(YYYY-MM-DD)입니다.")]
    since: Option<String>,
    #[arg(long, help = "끝 날짜(YYYY-MM-DD)입니다. 기본값은 오늘입니다.")]
    until: Option<String>,
    #[arg(long, value_enum, help = "한 에이전트만 봅니다.")]
    agent: Option<Agent>,
    #[arg(long, help = "경로에 이 글자가 들어간 프로젝트만 봅니다.")]
    project: Option<String>,
    #[arg(long, default_value_t = 20, help = "최대 행 수입니다.")]
    limit: u32,
}

#[derive(Clone, Copy, ValueEnum)]
enum Kind {
    Tokens,
    Tools,
    Hooks,
}

#[derive(Clone, Copy, ValueEnum)]
enum By {
    Project,
    Repo,
    Model,
    Agent,
    Session,
    Day,
    Tool,
    Hook,
    Event,
}

#[derive(Clone, Copy, ValueEnum)]
enum Agent {
    Claude,
    Codex,
}

impl Stats {
    fn params(&self) -> StatsParams {
        let kind = match self.kind {
            Kind::Tokens => StatsKind::Tokens,
            Kind::Tools => StatsKind::Tools,
            Kind::Hooks => StatsKind::Hooks,
        };
        let default = match kind {
            StatsKind::Tokens => StatsBy::Project,
            StatsKind::Tools => StatsBy::Tool,
            StatsKind::Hooks => StatsBy::Hook,
        };
        let by = self.by.map_or(default, |by| match by {
            By::Project => StatsBy::Project,
            By::Repo => StatsBy::Repo,
            By::Model => StatsBy::Model,
            By::Agent => StatsBy::Agent,
            By::Session => StatsBy::Session,
            By::Day => StatsBy::Day,
            By::Tool => StatsBy::Tool,
            By::Hook => StatsBy::Hook,
            By::Event => StatsBy::Event,
        });
        StatsParams {
            kind,
            by,
            since: self.since.clone(),
            until: self.until.clone(),
            utc_offset_minutes: local_offset_minutes(),
            agent: self.agent.map(|agent| match agent {
                Agent::Claude => UsageProvider::Claude,
                Agent::Codex => UsageProvider::Codex,
            }),
            project: self.project.clone(),
            limit: Some(self.limit),
            days: Some(self.days.max(1)),
        }
    }
}

pub(in crate::commands) fn execute(args: &Stats, json: bool) -> Result<(), Error> {
    let client = Client::connect(&options()?)?;
    let params = args.params();
    let mut result: StatsResult = client.call_with_timeout(STATS, &params, STATS_TIMEOUT)?;
    let waited = result.indexing.is_some();
    while let Some(progress) = result.indexing {
        if !json {
            let mut err = std::io::stderr().lock();
            drop(write!(
                err,
                "\r기록을 색인하는 중… {}/{}",
                progress.done, progress.total
            ));
            drop(err.flush());
        }
        thread::sleep(POLL);
        result = client.call_with_timeout(STATS, &params, STATS_TIMEOUT)?;
    }
    if json {
        return output::ok(&result, true);
    }
    if waited {
        eprint_clear();
    }
    show(params.kind, &result.rows)
}

fn eprint_clear() {
    let mut err = std::io::stderr().lock();
    drop(write!(err, "\r\x1b[K"));
    drop(err.flush());
}

fn show(kind: StatsKind, rows: &[StatsRow]) -> Result<(), Error> {
    if rows.is_empty() {
        return output::line(format_args!("이 기간의 기록이 없습니다."));
    }
    let header: &[&str] = match kind {
        StatsKind::Tokens => &["입력", "캐시 쓰기", "캐시 읽기", "출력", "응답"],
        StatsKind::Tools => &["호출", "실패", "평균", "합계"],
        StatsKind::Hooks => &["실행", "실패", "평균", "최대", "합계"],
    };
    let cells: Vec<Vec<String>> = rows.iter().map(|row| cells(kind, row)).collect();
    let widths: Vec<usize> = (0..header.len())
        .map(|column| {
            cells
                .iter()
                .filter_map(|row| row.get(column))
                .map(|cell| cell.chars().count())
                .chain(header.get(column).map(|title| title.chars().count() * 2))
                .max()
                .unwrap_or(0)
        })
        .collect();
    let titles: Vec<String> = header
        .iter()
        .zip(&widths)
        .map(|(title, width)| pad(title, *width))
        .collect();
    output::line(format_args!("{}", titles.join("  ")))?;
    for (row, values) in rows.iter().zip(cells) {
        let numbers: Vec<String> = values
            .iter()
            .zip(&widths)
            .map(|(value, width)| format!("{value:>width$}"))
            .collect();
        output::line(format_args!(
            "{}  {}",
            numbers.join("  "),
            short_path(&row.key)
        ))?;
    }
    Ok(())
}

/// Right-aligns a Korean title, whose characters take two columns each.
fn pad(title: &str, width: usize) -> String {
    let used = title.chars().count() * 2;
    format!("{}{title}", " ".repeat(width.saturating_sub(used)))
}

fn cells(kind: StatsKind, row: &StatsRow) -> Vec<String> {
    let value = |value: Option<u64>| value.unwrap_or(0);
    match kind {
        StatsKind::Tokens => [
            row.input,
            row.cache_write,
            row.cache_read,
            row.output,
            row.responses,
        ]
        .into_iter()
        .map(|value| compact(value.unwrap_or(0)))
        .collect(),
        StatsKind::Tools | StatsKind::Hooks => {
            let calls = value(row.calls);
            let total = value(row.total_ms);
            let average = total.checked_div(calls).unwrap_or(0);
            let mut columns = vec![
                compact(calls),
                compact(value(row.failures)),
                millis(average),
            ];
            if kind == StatsKind::Hooks {
                columns.push(millis(value(row.max_ms)));
            }
            columns.push(millis(total));
            columns
        }
    }
}

fn compact(value: u64) -> String {
    match value {
        0..1_000 => value.to_string(),
        1_000..1_000_000 => tenths(value, 1_000, "K"),
        1_000_000..1_000_000_000 => tenths(value, 1_000_000, "M"),
        _ => tenths(value, 1_000_000_000, "B"),
    }
}

fn millis(value: u64) -> String {
    match value {
        0..1_000 => format!("{value}ms"),
        1_000..60_000 => tenths(value, 1_000, "s"),
        60_000..3_600_000 => format!("{}m", value / 60_000),
        _ => tenths(value, 3_600_000, "h"),
    }
}

/// Formats `value / unit` with one decimal place, truncating.
fn tenths(value: u64, unit: u64, suffix: &str) -> String {
    let scaled = value / (unit / 10);
    format!("{}.{}{suffix}", scaled / 10, scaled % 10)
}

fn short_path(key: &str) -> String {
    std::env::home_dir()
        .and_then(|home| home.to_str().map(str::to_owned))
        .and_then(|home| key.strip_prefix(&home).map(|rest| format!("~{rest}")))
        .unwrap_or_else(|| key.to_owned())
}

/// Reads the local UTC offset from `date +%z`, falling back to UTC.
fn local_offset_minutes() -> i32 {
    let Ok(output) = Command::new("date").arg("+%z").output() else {
        return 0;
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let text = text.trim();
    let (sign, digits) = match text.split_at_checked(1) {
        Some(("+", digits)) => (1, digits),
        Some(("-", digits)) => (-1, digits),
        _ => return 0,
    };
    let hours: i32 = digits.get(..2).and_then(|h| h.parse().ok()).unwrap_or(0);
    let minutes: i32 = digits.get(2..4).and_then(|m| m.parse().ok()).unwrap_or(0);
    sign * (hours * 60 + minutes)
}

#[cfg(test)]
mod tests {
    use super::{compact, millis, pad};

    #[test]
    fn numbers_are_compact() {
        assert_eq!(compact(999), "999");
        assert_eq!(compact(1_250_000), "1.2M");
        assert_eq!(millis(40), "40ms");
        assert_eq!(millis(2_500), "2.5s");
        assert_eq!(millis(5_400_000), "1.5h");
        assert_eq!(pad("입력", 6), "  입력");
    }
}
