//! Schema and writes of the usage index.

use std::collections::BTreeMap;

use krill_protocol::usage::UsageProvider;
use rusqlite::{Connection, OptionalExtension, params};

use super::parse::{Context, Pending, Totals};

/// Unmatched tool calls older than this are dropped.
const PENDING_TTL_MS: i64 = 24 * 3_600_000;

const SCHEMA: &str = "
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS files (
    path TEXT PRIMARY KEY,
    agent TEXT NOT NULL,
    offset INTEGER NOT NULL,
    project TEXT NOT NULL,
    session TEXT NOT NULL,
    last_message TEXT NOT NULL,
    model TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS repos (
    project TEXT PRIMARY KEY,
    repo TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pending_tools (
    path TEXT NOT NULL,
    call_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    at_ms INTEGER NOT NULL,
    PRIMARY KEY (path, call_id)
);
CREATE TABLE IF NOT EXISTS tokens (
    hour INTEGER NOT NULL,
    agent TEXT NOT NULL,
    project TEXT NOT NULL,
    model TEXT NOT NULL,
    session TEXT NOT NULL,
    input INTEGER NOT NULL,
    cache_write INTEGER NOT NULL,
    cache_read INTEGER NOT NULL,
    output INTEGER NOT NULL,
    reasoning INTEGER NOT NULL,
    responses INTEGER NOT NULL,
    PRIMARY KEY (hour, agent, project, model, session)
);
CREATE TABLE IF NOT EXISTS tools (
    hour INTEGER NOT NULL,
    agent TEXT NOT NULL,
    project TEXT NOT NULL,
    tool TEXT NOT NULL,
    calls INTEGER NOT NULL,
    failures INTEGER NOT NULL,
    total_ms INTEGER NOT NULL,
    max_ms INTEGER NOT NULL,
    PRIMARY KEY (hour, agent, project, tool)
);
CREATE TABLE IF NOT EXISTS hooks (
    hour INTEGER NOT NULL,
    project TEXT NOT NULL,
    hook TEXT NOT NULL,
    event TEXT NOT NULL,
    runs INTEGER NOT NULL,
    failures INTEGER NOT NULL,
    total_ms INTEGER NOT NULL,
    max_ms INTEGER NOT NULL,
    PRIMARY KEY (hour, project, hook, event)
);
";

/// Bumped whenever parsing or tables change; an older index is rebuilt from the logs.
const VERSION: i64 = 2;

pub(super) fn init(conn: &Connection) -> rusqlite::Result<()> {
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version != VERSION {
        conn.execute_batch(
            "DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS pending_tools;
             DROP TABLE IF EXISTS tokens; DROP TABLE IF EXISTS tools;
             DROP TABLE IF EXISTS hooks; DROP TABLE IF EXISTS repos;",
        )?;
    }
    conn.execute_batch(SCHEMA)?;
    conn.pragma_update(None, "user_version", VERSION)
}

pub(super) fn agent_name(agent: UsageProvider) -> &'static str {
    match agent {
        UsageProvider::Claude => "claude",
        UsageProvider::Codex => "codex",
    }
}

pub(super) fn offsets(conn: &Connection) -> rusqlite::Result<BTreeMap<String, u64>> {
    let mut statement = conn.prepare("SELECT path, offset FROM files")?;
    let rows = statement.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
    })?;
    rows.map(|row| row.map(|(path, offset)| (path, u64::try_from(offset).unwrap_or(0))))
        .collect()
}

pub(super) fn file(conn: &Connection, path: &str) -> rusqlite::Result<(u64, Context)> {
    let found = conn
        .query_row(
            "SELECT offset, project, session, last_message, model FROM files WHERE path = ?1",
            [path],
            |row| {
                Ok((
                    u64::try_from(row.get::<_, i64>(0)?).unwrap_or(0),
                    Context {
                        project: row.get(1)?,
                        session: row.get(2)?,
                        last_message: row.get(3)?,
                        model: row.get(4)?,
                    },
                ))
            },
        )
        .optional()?;
    Ok(found.unwrap_or_default())
}

pub(super) fn pending(
    conn: &Connection,
    path: &str,
) -> rusqlite::Result<BTreeMap<String, Pending>> {
    let mut statement =
        conn.prepare("SELECT call_id, tool, at_ms FROM pending_tools WHERE path = ?1")?;
    let rows = statement.query_map([path], |row| {
        Ok((
            row.get::<_, String>(0)?,
            Pending {
                tool: row.get(1)?,
                at_ms: row.get(2)?,
            },
        ))
    })?;
    rows.collect()
}

pub(super) struct Commit<'a> {
    pub(super) path: &'a str,
    pub(super) agent: UsageProvider,
    pub(super) offset: u64,
    pub(super) context: &'a Context,
    pub(super) pending: &'a BTreeMap<String, Pending>,
    pub(super) totals: &'a Totals,
}

pub(super) fn commit(conn: &mut Connection, commit: &Commit<'_>) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    let agent = agent_name(commit.agent);
    {
        let mut tokens = tx.prepare_cached(
            "INSERT INTO tokens VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT DO UPDATE SET input = input + ?6, cache_write = cache_write + ?7,
             cache_read = cache_read + ?8, output = output + ?9, reasoning = reasoning + ?10,
             responses = responses + ?11",
        )?;
        for (key, sum) in &commit.totals.tokens {
            let _rows = tokens.execute(params![
                key.hour,
                agent,
                key.project,
                key.model,
                key.session,
                sql(sum.input),
                sql(sum.cache_write),
                sql(sum.cache_read),
                sql(sum.output),
                sql(sum.reasoning),
                sql(sum.responses),
            ])?;
        }
        let mut tools = tx.prepare_cached(
            "INSERT INTO tools VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT DO UPDATE SET calls = calls + ?5, failures = failures + ?6,
             total_ms = total_ms + ?7, max_ms = max(max_ms, ?8)",
        )?;
        for (key, sum) in &commit.totals.tools {
            let _rows = tools.execute(params![
                key.hour,
                agent,
                key.project,
                key.tool,
                sql(sum.calls),
                sql(sum.failures),
                sql(sum.total_ms),
                sql(sum.max_ms),
            ])?;
        }
        let mut hooks = tx.prepare_cached(
            "INSERT INTO hooks VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT DO UPDATE SET runs = runs + ?5, failures = failures + ?6,
             total_ms = total_ms + ?7, max_ms = max(max_ms, ?8)",
        )?;
        for (key, sum) in &commit.totals.hooks {
            let _rows = hooks.execute(params![
                key.hour,
                key.project,
                key.hook,
                key.event,
                sql(sum.calls),
                sql(sum.failures),
                sql(sum.total_ms),
                sql(sum.max_ms),
            ])?;
        }
    }
    save_file(&tx, commit, agent)?;
    tx.commit()
}

fn save_file(
    tx: &rusqlite::Transaction<'_>,
    commit: &Commit<'_>,
    agent: &str,
) -> rusqlite::Result<()> {
    let _rows = tx.execute(
        "INSERT INTO files VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT DO UPDATE SET offset = ?3, project = ?4, session = ?5, last_message = ?6,
         model = ?7",
        params![
            commit.path,
            agent,
            sql(commit.offset),
            commit.context.project,
            commit.context.session,
            commit.context.last_message,
            commit.context.model,
        ],
    )?;
    let _rows = tx.execute("DELETE FROM pending_tools WHERE path = ?1", [commit.path])?;
    let newest = commit
        .pending
        .values()
        .map(|call| call.at_ms)
        .max()
        .unwrap_or(0);
    let mut insert = tx.prepare_cached("INSERT INTO pending_tools VALUES (?1, ?2, ?3, ?4)")?;
    for (id, call) in commit.pending {
        if newest - call.at_ms < PENDING_TTL_MS {
            let _rows = insert.execute(params![commit.path, id, call.tool, call.at_ms])?;
        }
    }
    Ok(())
}

fn sql(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}
