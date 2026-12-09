use rusqlite::{Connection, TransactionBehavior};

use super::StoreError;

const MIGRATIONS: &[(i64, &str)] = &[
    (1, INITIAL_SCHEMA),
    (2, ORCHESTRATION_SCHEMA),
    (3, REMOTE_SCHEMA),
    (4, PAIR_OFFER_OWNER),
    (5, SHARED_LAYOUT),
    (6, PUSH_HANDLE),
];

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

const ORCHESTRATION_SCHEMA: &str = r"
ALTER TABLE runs ADD COLUMN objective TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN note TEXT;
ALTER TABLE dispatches ADD COLUMN spec TEXT NOT NULL DEFAULT '';
ALTER TABLE dispatches ADD COLUMN preamble TEXT NOT NULL DEFAULT '';
ALTER TABLE dispatches ADD COLUMN outcome TEXT CHECK (outcome IN ('succeeded', 'failed'));
ALTER TABLE dispatches ADD COLUMN last_error TEXT;
ALTER TABLE dispatches ADD COLUMN report_sequence INTEGER REFERENCES messages(sequence);
ALTER TABLE messages ADD COLUMN run_id INTEGER REFERENCES runs(id);
ALTER TABLE messages ADD COLUMN recipient_terminal_id INTEGER;

-- Preserve routing for mail written before the resolved address was stored.
UPDATE messages SET recipient_terminal_id = CASE
    WHEN recipient GLOB 'term:[0-9]*' AND substr(recipient, 6) NOT GLOB '*[^0-9]*'
        THEN CAST(substr(recipient, 6) AS INTEGER)
    WHEN recipient GLOB 'run:*' THEN
        (SELECT coordinator_terminal_id FROM runs WHERE recipient = 'run:' || id)
    WHEN recipient GLOB 'dispatch:*' THEN
        (SELECT terminal_id FROM dispatches WHERE recipient = 'dispatch:' || id)
END;
UPDATE messages SET run_id = COALESCE(
    (SELECT id FROM runs WHERE recipient = 'run:' || id),
    (SELECT run_id FROM dispatches WHERE recipient = 'dispatch:' || id),
    (SELECT id FROM runs WHERE sender = 'run:' || id),
    (SELECT run_id FROM dispatches WHERE sender = 'dispatch:' || id)
);

CREATE INDEX messages_terminal_fifo ON messages(recipient_terminal_id, sequence);
CREATE INDEX messages_terminal_unread ON messages(recipient_terminal_id, sequence) WHERE read = 0;
";

const REMOTE_SCHEMA: &str = r"
-- Remote timestamps store Unix seconds.
CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    public_key BLOB NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER,
    revoked_at INTEGER
) STRICT;

CREATE TABLE pair_offers (
    secret_hash BLOB PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    failures INTEGER NOT NULL DEFAULT 0
) STRICT;
";

const PAIR_OFFER_OWNER: &str = r"
ALTER TABLE pair_offers ADD COLUMN used_by BLOB;
ALTER TABLE pair_offers DROP COLUMN failures;
";

const SHARED_LAYOUT: &str = "
CREATE TABLE layout (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    rev INTEGER NOT NULL,
    doc TEXT NOT NULL
) STRICT;
";

const PUSH_HANDLE: &str = "ALTER TABLE devices ADD COLUMN push_handle TEXT;";

#[cfg(test)]
mod tests {
    use super::{INITIAL_SCHEMA, REMOTE_SCHEMA, apply};
    use rusqlite::Connection;

    #[test]
    fn migration_four_preserves_consumed_offers_without_an_owner() -> Result<(), super::StoreError>
    {
        let mut connection = Connection::open_in_memory()?;
        connection.execute_batch(REMOTE_SCHEMA)?;
        connection.execute_batch(
            "PRAGMA user_version = 3;
            INSERT INTO pair_offers VALUES (X'01', 300, 100, 5);",
        )?;
        apply(&mut connection)?;
        let pair: (i64, Option<Vec<u8>>) =
            connection.query_row("SELECT used_at, used_by FROM pair_offers", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })?;
        assert_eq!(pair, (100, None));
        Ok(())
    }

    #[test]
    fn migration_two_preserves_v1_rows_and_backfills_mailboxes() -> Result<(), super::StoreError> {
        let mut connection = Connection::open_in_memory()?;
        connection.pragma_update(None, "foreign_keys", true)?;
        connection.execute_batch(INITIAL_SCHEMA)?;
        connection.execute_batch(
            "PRAGMA user_version = 1;
             INSERT INTO runs VALUES (1, 10, 100);
             INSERT INTO tasks (id, run_id, title, created_at, updated_at) VALUES (1, 1, 'old', 100, 100);
             INSERT INTO dispatches (id, task_id, run_id, terminal_id, agent, attempt, status, created_at, updated_at)
                 VALUES (1, 1, 1, 11, 'claude', 1, 'dispatched', 100, 100);
             INSERT INTO messages (sender, recipient, type, subject, body, created_at, delivered_at)
                 VALUES ('dispatch:1', 'run:1', 'question', 'old', 'body', 100, 101),
                        ('run:1', 'dispatch:1', 'answer', 'old', 'body', 101, NULL),
                        ('term:1', 'term:23', 'status', 'old', 'body', 102, NULL);",
        )?;
        apply(&mut connection)?;
        apply(&mut connection)?;
        let objective: String =
            connection.query_row("SELECT objective FROM runs", [], |row| row.get(0))?;
        assert_eq!(objective, "");
        let mut query = connection.prepare(
            "SELECT run_id, recipient_terminal_id, delivered_at FROM messages ORDER BY sequence",
        )?;
        let mail = query
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect::<rusqlite::Result<Vec<(Option<i64>, i64, Option<i64>)>>>()?;
        assert_eq!(
            mail,
            [
                (Some(1), 10, Some(101)),
                (Some(1), 11, None),
                (None, 23, None)
            ]
        );
        Ok(())
    }
}
