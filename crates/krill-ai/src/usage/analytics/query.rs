//! Aggregation queries over the usage index.

use std::path::Path;

use krill_protocol::usage::{StatsBy, StatsKind, StatsParams, StatsRow, UsageProvider};
use rusqlite::types::Value;
use rusqlite::{Connection, Row, params_from_iter};

use super::parse::days_from_date;
use super::store::agent_name;
use krill_ide::git;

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
    let join = if params.by == StatsBy::Repo {
        resolve_repos(conn).map_err(|error| error.to_string())?;
        "JOIN repos r ON r.project = t.project"
    } else {
        ""
    };
    // Hook rows come only from Claude and carry no agent column.
    let agent_filter = if params.kind == StatsKind::Hooks {
        ""
    } else {
        "AND (?4 IS NULL OR t.agent = ?4)"
    };
    let order = if params.by == StatsBy::Day {
        "key"
    } else {
        order
    };
    let sql = format!(
        "SELECT {column} AS key, {sums} FROM {table} t {join}
         WHERE t.hour >= ?2 AND t.hour < ?3 {agent_filter}
         AND (?5 IS NULL OR instr(t.project, ?5) > 0)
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
    const DAY: &str = "date(t.hour * 3600 + ?1, 'unixepoch')";
    match (kind, by) {
        (_, StatsBy::Project) => Some("t.project"),
        (_, StatsBy::Repo) => Some("r.repo"),
        (_, StatsBy::Day) => Some(DAY),
        (StatsKind::Tokens | StatsKind::Tools, StatsBy::Agent) => Some("t.agent"),
        (StatsKind::Tokens, StatsBy::Model) => Some("t.model"),
        (StatsKind::Tokens, StatsBy::Session) => Some("t.session"),
        (StatsKind::Tools, StatsBy::Tool) => Some("t.tool"),
        (StatsKind::Hooks, StatsBy::Hook) => Some("t.hook"),
        (StatsKind::Hooks, StatsBy::Event) => Some("t.event"),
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

/// Maps every project not yet mapped to its repository, caching the answer.
fn resolve_repos(conn: &Connection) -> rusqlite::Result<()> {
    let mut statement = conn.prepare(
        "SELECT project FROM tokens UNION SELECT project FROM tools UNION SELECT project FROM hooks
         EXCEPT SELECT project FROM repos",
    )?;
    let projects: Vec<String> = statement
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let mut insert = conn.prepare_cached("INSERT OR REPLACE INTO repos VALUES (?1, ?2)")?;
    for project in projects {
        let _rows = insert.execute([&project, &repo_of(&project)])?;
    }
    Ok(())
}

/// Finds the repository a project path belongs to, even after its worktree was removed.
pub(super) fn repo_of(project: &str) -> String {
    let path = Path::new(project);
    if path.is_dir()
        && let Ok(root) = git::main_worktree(path)
    {
        return root.to_string_lossy().into_owned();
    }
    // Removed agent worktrees and design runs live inside the repository they came from.
    ["/.claude/worktrees/", "/.omd/runs/", "/.git/"]
        .iter()
        .find_map(|marker| project.split_once(marker).map(|(base, _)| base.to_owned()))
        .unwrap_or_else(|| project.to_owned())
}
