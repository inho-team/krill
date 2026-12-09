//! Aggregation queries over the usage index.

use krill_protocol::usage::{StatsBy, StatsKind, StatsParams, StatsRow, UsageProvider};
use rusqlite::types::Value;
use rusqlite::{Connection, Row, params_from_iter};

use super::parse::days_from_date;
use super::store::agent_name;

const DEFAULT_DAYS: i64 = 30;
const DEFAULT_LIMIT: u32 = 20;

pub(super) fn run(
    conn: &Connection,
    params: &StatsParams,
    today: i64,
) -> Result<Vec<StatsRow>, String> {
    let column = group_column(params.kind, params.by).ok_or_else(|| {
        format!(
            "{:?} 통계는 {:?} 기준으로 묶을 수 없습니다",
            params.kind, params.by
        )
    })?;
    if params.kind == StatsKind::Hooks && params.agent == Some(UsageProvider::Codex) {
        return Ok(Vec::new());
    }
    let until = day(params.until.as_deref(), today)?;
    let days = params
        .days
        .map_or(DEFAULT_DAYS, |days| i64::from(days.max(1)));
    let since = day(params.since.as_deref(), until - (days - 1))?;
    let shift_hours = i64::from(params.utc_offset_minutes).div_euclid(60);
    let agent = params
        .agent
        .filter(|_| params.kind != StatsKind::Hooks)
        .map_or(Value::Null, |agent| {
            Value::Text(agent_name(agent).to_owned())
        });
    let project = params.project.clone().map_or(Value::Null, Value::Text);
    let values = [
        Value::Integer(i64::from(params.utc_offset_minutes) * 60),
        Value::Integer(since * 24 - shift_hours),
        Value::Integer((until + 1) * 24 - shift_hours),
        agent,
        project,
        Value::Integer(i64::from(params.limit.unwrap_or(DEFAULT_LIMIT))),
    ];
    let (table, sums, order) = shape(params.kind);
    // Hook rows come only from Claude and carry no agent column.
    let agent_filter = if params.kind == StatsKind::Hooks {
        ""
    } else {
        "AND (?4 IS NULL OR agent = ?4)"
    };
    let order = if params.by == StatsBy::Day {
        "key"
    } else {
        order
    };
    let sql = format!(
        "SELECT {column} AS key, {sums} FROM {table}
         WHERE hour >= ?2 AND hour < ?3 {agent_filter}
         AND (?5 IS NULL OR instr(project, ?5) > 0)
         GROUP BY key ORDER BY {order} LIMIT ?6"
    );
    let mut statement = conn.prepare(&sql).map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params_from_iter(values), |row| read_row(params.kind, row))
        .map_err(|error| error.to_string())?;
    rows.collect::<rusqlite::Result<_>>()
        .map_err(|error| error.to_string())
}

fn group_column(kind: StatsKind, by: StatsBy) -> Option<&'static str> {
    const DAY: &str = "date(hour * 3600 + ?1, 'unixepoch')";
    match (kind, by) {
        (_, StatsBy::Project) => Some("project"),
        (_, StatsBy::Day) => Some(DAY),
        (StatsKind::Tokens | StatsKind::Tools, StatsBy::Agent) => Some("agent"),
        (StatsKind::Tokens, StatsBy::Model) => Some("model"),
        (StatsKind::Tokens, StatsBy::Session) => Some("session"),
        (StatsKind::Tools, StatsBy::Tool) => Some("tool"),
        (StatsKind::Hooks, StatsBy::Hook) => Some("hook"),
        (StatsKind::Hooks, StatsBy::Event) => Some("event"),
        _ => None,
    }
}

fn shape(kind: StatsKind) -> (&'static str, &'static str, &'static str) {
    match kind {
        StatsKind::Tokens => (
            "tokens",
            "SUM(input), SUM(cache_write), SUM(cache_read), SUM(output), SUM(reasoning), SUM(responses)",
            "SUM(input + cache_write + cache_read + output) DESC",
        ),
        StatsKind::Tools => (
            "tools",
            "SUM(calls), SUM(failures), SUM(total_ms), MAX(max_ms)",
            "SUM(calls) DESC",
        ),
        StatsKind::Hooks => (
            "hooks",
            "SUM(runs), SUM(failures), SUM(total_ms), MAX(max_ms)",
            "SUM(total_ms) DESC",
        ),
    }
}

fn read_row(kind: StatsKind, row: &Row<'_>) -> rusqlite::Result<StatsRow> {
    let number = |index: usize| -> rusqlite::Result<Option<u64>> {
        Ok(Some(u64::try_from(row.get::<_, i64>(index)?).unwrap_or(0)))
    };
    let mut stats = StatsRow {
        key: row.get(0)?,
        ..StatsRow::default()
    };
    if kind == StatsKind::Tokens {
        stats.input = number(1)?;
        stats.cache_write = number(2)?;
        stats.cache_read = number(3)?;
        stats.output = number(4)?;
        stats.reasoning = number(5)?;
        stats.responses = number(6)?;
    } else {
        stats.calls = number(1)?;
        stats.failures = number(2)?;
        stats.total_ms = number(3)?;
        stats.max_ms = number(4)?;
    }
    Ok(stats)
}

fn day(text: Option<&str>, default: i64) -> Result<i64, String> {
    text.map_or(Ok(default), |text| {
        days_from_date(text).ok_or_else(|| format!("날짜는 YYYY-MM-DD 형식이어야 합니다: {text}"))
    })
}
