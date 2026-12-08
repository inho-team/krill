use rusqlite::{Connection, TransactionBehavior};

use super::StoreError;

const MIGRATIONS: &[(i64, &str)] = &[(1, INITIAL_SCHEMA)];

pub(super) fn apply(connection: &mut Connection) -> Result<(), StoreError> {
    // Serialize the version check and migration with other openers of the database.
    let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current: i64 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let latest = MIGRATIONS.last().map_or(0, |&(version, _)| version);
    if !(0..=latest).contains(&current) {
        return Err(StoreError::UnsupportedVersion(current));
    }
    for &(version, sql) in MIGRATIONS.iter().filter(|&&(version, _)| version > current) {
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", version)?;
    }
    tx.commit()?;
    Ok(())
}

const INITIAL_SCHEMA: &str = r"
-- Timestamp columns store Unix milliseconds.

-- Registered repository roots and the default reference used for new worktrees.
CREATE TABLE repos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    default_branch TEXT NOT NULL,
    base_ref TEXT
) STRICT;

-- Managed worktrees, parent lineage, and user-facing metadata.
CREATE TABLE worktrees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    repo_id INTEGER NOT NULL REFERENCES repos(id),
    path TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    branch TEXT NOT NULL,
    base_ref TEXT NOT NULL,
    parent_id INTEGER REFERENCES worktrees(id) ON DELETE SET NULL,
    display_name TEXT,
    comment TEXT,
    status TEXT,
    UNIQUE (repo_id, name),
    UNIQUE (repo_id, branch)
) STRICT;

-- Orchestration runs and their coordinator terminal addresses.
CREATE TABLE runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    coordinator_terminal_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX runs_coordinator ON runs(coordinator_terminal_id, id);

-- Task specifications, dependency IDs, and lifecycle within each run.
CREATE TABLE tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL REFERENCES runs(id),
    title TEXT NOT NULL,
    spec TEXT NOT NULL DEFAULT '',
    deps TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(deps) AND json_type(deps) = 'array'),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'ready', 'dispatched', 'completed', 'failed', 'cancelled')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (run_id, id)
) STRICT;

-- Worker attempts, retry lineage, and terminal identity once the worker starts.
CREATE TABLE dispatches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL,
    run_id INTEGER NOT NULL,
    terminal_id INTEGER,
    worktree_id INTEGER REFERENCES worktrees(id) ON DELETE SET NULL,
    agent TEXT NOT NULL CHECK (agent IN ('claude', 'codex')),
    attempt INTEGER NOT NULL CHECK (attempt >= 1),
    retry_of INTEGER REFERENCES dispatches(id),
    status TEXT NOT NULL,
    holder_pid INTEGER,
    keep_open INTEGER NOT NULL DEFAULT 0 CHECK (keep_open IN (0, 1)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (run_id, task_id) REFERENCES tasks(run_id, id),
    UNIQUE (task_id, attempt)
) STRICT;
CREATE INDEX dispatches_terminal ON dispatches(terminal_id, id);

-- Addressed mailbox entries ordered by a stable sequence, with delivery and read state.
CREATE TABLE messages (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    sender TEXT NOT NULL,
    recipient TEXT NOT NULL,
    type TEXT NOT NULL,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    thread INTEGER REFERENCES messages(sequence),
    payload TEXT CHECK (payload IS NULL OR json_valid(payload)),
    read INTEGER NOT NULL DEFAULT 0 CHECK (read IN (0, 1)),
    created_at INTEGER NOT NULL,
    delivered_at INTEGER
) STRICT;
CREATE INDEX messages_inbox ON messages(recipient, read, sequence);

-- Idempotent request fingerprints and serialized results scoped to the caller.
CREATE TABLE receipts (
    caller TEXT NOT NULL,
    request_id TEXT NOT NULL,
    payload_hash BLOB NOT NULL,
    result TEXT NOT NULL CHECK (json_valid(result)),
    PRIMARY KEY (caller, request_id)
) STRICT, WITHOUT ROWID;
";
