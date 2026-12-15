use rusqlite::{Connection, OptionalExtension, TransactionBehavior, ffi};

use super::StoreError;

const MIGRATIONS: &[(i64, &str)] = &[
    (1, INITIAL_SCHEMA),
    (2, ORCHESTRATION_SCHEMA),
    (3, REMOTE_SCHEMA),
    (4, PAIR_OFFER_OWNER),
    (5, SHARED_LAYOUT),
    (6, PUSH_HANDLE),
    (7, BOTS_SCHEMA),
    (8, WIKI_SCHEMA),
    (9, BOT_MEMORY_SCHEMA),
    (ORCH_TIERS_VERSION, ORCH_TIERS_SCHEMA),
    (11, ORCH_RECOVERY_SCHEMA),
    (SHARED_WIKI_VERSION, SHARED_WIKI_SCHEMA),
    (13, COMPLETION_EVIDENCE_SCHEMA),
];

const ORCH_TIERS_VERSION: i64 = 10;
const SHARED_WIKI_VERSION: i64 = 12;

const ORCH_RECOVERY_SCHEMA: &str = r"
ALTER TABLE dispatches ADD COLUMN stop_generation INTEGER;
ALTER TABLE decisions ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0);
ALTER TABLE job_runs ADD COLUMN launch_stage INTEGER NOT NULL DEFAULT 0
    CHECK (launch_stage IN (0, 1, 2, 3));
ALTER TABLE job_runs ADD COLUMN manual INTEGER NOT NULL DEFAULT 0 CHECK (manual IN (0, 1));
";

// Rows completed before this version keep NULL: the store never invents how
// an old completion was confirmed.
const COMPLETION_EVIDENCE_SCHEMA: &str = r"
ALTER TABLE tasks ADD COLUMN evidence TEXT
    CHECK (evidence IN ('verified', 'reported', 'coordinator'));
ALTER TABLE tickets ADD COLUMN evidence TEXT
    CHECK (evidence IN ('verified', 'reported', 'user'));
";

pub(super) fn apply(connection: &mut Connection) -> Result<(), StoreError> {
    let current = connection.pragma_query_one::<i64>(None, "user_version")?;
    if current >= SHARED_WIKI_VERSION {
        return apply_pending(connection, false);
    }

    // Replacing referenced tables must preserve child rows and avoid ON DELETE actions.
    // SQLite only lets us change foreign-key enforcement outside a transaction.
    let foreign_keys: bool = connection.pragma_query_one(None, "foreign_keys")?;
    connection.pragma_update(None, "foreign_keys", false)?;
    let result = apply_pending(connection, true);
    connection.pragma_update(None, "foreign_keys", foreign_keys)?;
    result
}

pub(super) fn latest_version() -> i64 {
    MIGRATIONS.last().map_or(0, |&(version, _)| version)
}

fn apply_pending(connection: &mut Connection, check_foreign_keys: bool) -> Result<(), StoreError> {
    // Serialize the version check and migration with other openers of the database.
    let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current: i64 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let latest = latest_version();
    if !(0..=latest).contains(&current) {
        return Err(StoreError::UnsupportedVersion(current));
    }
    for &(version, sql) in MIGRATIONS.iter().filter(|&&(version, _)| version > current) {
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", version)?;
    }
    if check_foreign_keys && current < latest {
        let violation = tx
            .query_row("PRAGMA foreign_key_check", [], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(2)?))
            })
            .optional()?;
        if let Some((child, parent)) = violation {
            return Err(rusqlite::Error::SqliteFailure(
                ffi::Error::new(ffi::SQLITE_CONSTRAINT_FOREIGNKEY),
                Some(format!(
                    "migration left a foreign key violation from {child} to {parent}"
                )),
            )
            .into());
        }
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

const BOTS_SCHEMA: &str = "
-- Registered bots; the home chat terminal and session are NULL while none exists.
CREATE TABLE bots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('secretary', 'member')),
    agent TEXT NOT NULL CHECK (agent IN ('claude', 'codex')),
    model TEXT,
    home TEXT NOT NULL,
    home_terminal INTEGER,
    home_session TEXT,
    env TEXT CHECK (env IS NULL OR (json_valid(env) AND json_type(env) = 'array')),
    created_at INTEGER NOT NULL,
    archived_at INTEGER
) STRICT;
CREATE UNIQUE INDEX bots_one_secretary ON bots(role)
    WHERE role = 'secretary' AND archived_at IS NULL;
CREATE INDEX bots_home_terminal ON bots(home_terminal) WHERE home_terminal IS NOT NULL;

-- Tickets are assigned to a bot name or 'me'.
CREATE TABLE tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'in_progress', 'blocked', 'done', 'cancelled')),
    assignee TEXT,
    created_by TEXT NOT NULL,
    due_at INTEGER,
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
    blocked_reason TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    closed_at INTEGER,
    CHECK (status <> 'blocked' OR blocked_reason IS NOT NULL)
) STRICT;
CREATE INDEX tickets_assignee ON tickets(assignee, status);

CREATE TABLE ticket_watchers (
    ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    watcher TEXT NOT NULL,
    PRIMARY KEY (ticket_id, watcher)
) STRICT, WITHOUT ROWID;

-- Comments and change history; from_value and to_value hold the old and new values.
CREATE TABLE ticket_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('comment', 'status', 'assign', 'watch', 'edit')),
    body TEXT NOT NULL DEFAULT '',
    from_value TEXT,
    to_value TEXT
) STRICT;
CREATE INDEX ticket_events_ticket ON ticket_events(ticket_id, id);

CREATE TABLE ticket_runs (
    ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    run_id INTEGER NOT NULL REFERENCES runs(id),
    PRIMARY KEY (ticket_id, run_id)
) STRICT, WITHOUT ROWID;

-- Krill's own agenda; start and end times are Unix milliseconds in UTC.
CREATE TABLE agenda (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event', 'deadline', 'reminder')),
    starts_at INTEGER NOT NULL,
    ends_at INTEGER,
    all_day INTEGER NOT NULL DEFAULT 0 CHECK (all_day IN (0, 1)),
    ticket_id INTEGER REFERENCES tickets(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'krill',
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX agenda_starts ON agenda(starts_at);

CREATE TABLE agenda_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agenda_id INTEGER NOT NULL REFERENCES agenda(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    sent_at INTEGER
) STRICT;
CREATE INDEX agenda_reminders_due ON agenda_reminders(at) WHERE sent_at IS NULL;

-- Scheduled jobs that run a prompt in a bot's agent session.
CREATE TABLE jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bot TEXT NOT NULL,
    name TEXT NOT NULL,
    schedule TEXT NOT NULL,
    prompt TEXT NOT NULL,
    cwd TEXT,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    next_run_at INTEGER,
    last_run_at INTEGER,
    last_status TEXT CHECK (last_status IN ('ok', 'failed', 'skipped', 'missed')),
    failure_streak INTEGER NOT NULL DEFAULT 0,
    catch_up INTEGER NOT NULL DEFAULT 1 CHECK (catch_up IN (0, 1)),
    notify TEXT NOT NULL DEFAULT 'on_failure' CHECK (notify IN ('always', 'on_failure', 'never')),
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (bot, name)
) STRICT;
CREATE INDEX jobs_due ON jobs(next_run_at) WHERE enabled = 1;

CREATE TABLE job_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'failed', 'skipped', 'missed')),
    terminal INTEGER,
    summary TEXT
) STRICT;
CREATE INDEX job_runs_job ON job_runs(job_id, id);

-- Items that need the user's attention.
CREATE TABLE inbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('notify', 'ticket_blocked', 'ticket_to_me', 'reminder',
        'job_failed', 'job_disabled', 'job_blocked', 'hop_refused', 'env_missing')),
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    ticket_id INTEGER,
    job_id INTEGER,
    agenda_id INTEGER,
    message_id INTEGER,
    bot TEXT,
    created_at INTEGER NOT NULL,
    done_at INTEGER
) STRICT;
CREATE INDEX inbox_open ON inbox(id) WHERE done_at IS NULL;

-- Conversation depth of a message, and whether delivery should wake the recipient.
ALTER TABLE messages ADD COLUMN hop INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN wake INTEGER NOT NULL DEFAULT 1 CHECK (wake IN (0, 1));
";

const WIKI_SCHEMA: &str = "
-- Rebuild the Inbox to admit wiki kinds; SQLite cannot alter a CHECK constraint in place.
CREATE TABLE inbox_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('notify', 'ticket_blocked', 'ticket_to_me', 'reminder',
        'job_failed', 'job_disabled', 'job_blocked', 'hop_refused', 'env_missing',
        'wiki_batch', 'wiki_conflict')),
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    ticket_id INTEGER,
    job_id INTEGER,
    agenda_id INTEGER,
    message_id INTEGER,
    bot TEXT,
    created_at INTEGER NOT NULL,
    done_at INTEGER
) STRICT;
INSERT INTO inbox_new SELECT * FROM inbox;
-- Carry the AUTOINCREMENT high-water mark so ids of deleted items are never reused.
DELETE FROM sqlite_sequence WHERE name = 'inbox_new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'inbox_new', seq FROM sqlite_sequence
    WHERE name = 'inbox';
DROP TABLE inbox;
ALTER TABLE inbox_new RENAME TO inbox;
CREATE INDEX inbox_open ON inbox(id) WHERE done_at IS NULL;

-- Change batches proposed by the secretary; at most one waits for review at a time.
CREATE TABLE wiki_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'applied', 'partial', 'rejected')),
    inbox_id INTEGER REFERENCES inbox(id) ON DELETE SET NULL,
    commit_sha TEXT,
    decided_at INTEGER
) STRICT;
CREATE UNIQUE INDEX wiki_one_pending ON wiki_batches(status) WHERE status = 'pending';

-- Notes left by bots or the user; batch_id names the batch that cites a note.
CREATE TABLE wiki_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    source TEXT,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'used', 'dropped')),
    batch_id INTEGER REFERENCES wiki_batches(id)
) STRICT;
CREATE INDEX wiki_notes_open ON wiki_notes(id) WHERE status = 'pending';
CREATE INDEX wiki_notes_batch ON wiki_notes(batch_id) WHERE batch_id IS NOT NULL;

-- Sources the user added; path is relative to the wiki root and NULL until stored.
CREATE TABLE wiki_raw (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('file', 'url', 'text')),
    name TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'used', 'dropped')),
    batch_id INTEGER REFERENCES wiki_batches(id)
) STRICT;
CREATE INDEX wiki_raw_open ON wiki_raw(id) WHERE status = 'pending';
CREATE INDEX wiki_raw_batch ON wiki_raw(batch_id) WHERE batch_id IS NOT NULL;

-- Page changes in a batch; decision stays NULL until the batch is settled.
CREATE TABLE wiki_changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id INTEGER NOT NULL REFERENCES wiki_batches(id),
    path TEXT NOT NULL,
    op TEXT NOT NULL CHECK (op IN ('create', 'update', 'delete')),
    base_hash TEXT,
    content TEXT,
    reason TEXT NOT NULL,
    decision TEXT CHECK (decision IS NULL OR decision IN ('applied', 'excluded', 'conflict')),
    -- Mirrors the batch file rule: base_hash names an existing page, content a new one.
    CHECK ((base_hash IS NULL) = (op = 'create') AND (content IS NULL) = (op = 'delete')),
    UNIQUE (batch_id, path)
) STRICT;

-- The notes and raw sources each change cites; exactly one of the two is set per row.
CREATE TABLE wiki_change_sources (
    change_id INTEGER NOT NULL REFERENCES wiki_changes(id),
    note_id INTEGER REFERENCES wiki_notes(id),
    raw_id INTEGER REFERENCES wiki_raw(id),
    CHECK ((note_id IS NULL) <> (raw_id IS NULL))
) STRICT;
CREATE INDEX wiki_change_sources_change ON wiki_change_sources(change_id);

-- Notes and raw sources a batch proposes to drop without a page change; one of the two per row.
CREATE TABLE wiki_dismissals (
    batch_id INTEGER NOT NULL REFERENCES wiki_batches(id),
    note_id INTEGER REFERENCES wiki_notes(id),
    raw_id INTEGER REFERENCES wiki_raw(id),
    CHECK ((note_id IS NULL) <> (raw_id IS NULL))
) STRICT;
CREATE INDEX wiki_dismissals_batch ON wiki_dismissals(batch_id);

-- Small named facts kept across restarts, such as one-time setup steps already done.
CREATE TABLE kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;
";

const BOT_MEMORY_SCHEMA: &str = r#"
CREATE TABLE bot_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bot_id INTEGER NOT NULL REFERENCES bots(id),
    agent TEXT NOT NULL,
    session_id TEXT NOT NULL,
    transcript TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('home', 'job')),
    job_run_id INTEGER REFERENCES job_runs(id) ON DELETE SET NULL,
    started_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    UNIQUE (bot_id, session_id)
) STRICT;
CREATE INDEX bot_sessions_recent ON bot_sessions(bot_id, last_seen_at DESC, id DESC);

CREATE TABLE bot_memory_proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bot_id INTEGER NOT NULL REFERENCES bots(id),
    section TEXT NOT NULL CHECK (section IN ('pref', 'process')),
    op TEXT NOT NULL CHECK (op IN ('add', 'replace', 'remove')),
    "index" INTEGER,
    target_text TEXT,
    text TEXT,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'conflict')),
    reason TEXT,
    created_at INTEGER NOT NULL,
    decided_at INTEGER
) STRICT;
CREATE INDEX bot_memory_proposals_pending ON bot_memory_proposals(id) WHERE status = 'pending';

CREATE TABLE bot_memory_state (
    bot_id INTEGER PRIMARY KEY REFERENCES bots(id),
    last_hash TEXT NOT NULL
) STRICT;

CREATE TABLE bot_memory_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bot_id INTEGER NOT NULL REFERENCES bots(id),
    line TEXT NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX bot_memory_queue_bot ON bot_memory_queue(bot_id, id);

-- Rebuilding the Inbox fires ON DELETE SET NULL on links from existing wiki batches.
CREATE TEMP TABLE wiki_inbox_links AS
    SELECT id, inbox_id FROM wiki_batches WHERE inbox_id IS NOT NULL;

CREATE TABLE inbox_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('notify', 'ticket_blocked', 'ticket_to_me', 'reminder',
        'job_failed', 'job_disabled', 'job_blocked', 'hop_refused', 'env_missing',
        'wiki_batch', 'wiki_conflict', 'bot_memory', 'bot_memory_broken')),
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    ticket_id INTEGER,
    job_id INTEGER,
    agenda_id INTEGER,
    message_id INTEGER,
    bot TEXT,
    created_at INTEGER NOT NULL,
    done_at INTEGER
) STRICT;
INSERT INTO inbox_new SELECT * FROM inbox;
DELETE FROM sqlite_sequence WHERE name = 'inbox_new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'inbox_new', seq FROM sqlite_sequence
    WHERE name = 'inbox';
DROP TABLE inbox;
ALTER TABLE inbox_new RENAME TO inbox;
CREATE INDEX inbox_open ON inbox(id) WHERE done_at IS NULL;

UPDATE wiki_batches SET inbox_id = wiki_inbox_links.inbox_id
    FROM wiki_inbox_links WHERE wiki_batches.id = wiki_inbox_links.id;
DROP TABLE wiki_inbox_links;

INSERT INTO bot_sessions (bot_id, agent, session_id, transcript, kind, job_run_id, started_at, last_seen_at)
    SELECT id, agent, home_session, NULL, 'home', NULL, created_at, created_at
    FROM bots WHERE home_session IS NOT NULL;
"#;

const ORCH_TIERS_SCHEMA: &str = r"
-- Rebuild tasks so suspended decisions can hold a task in waiting_user.
CREATE TABLE tasks_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL REFERENCES runs(id),
    title TEXT NOT NULL,
    spec TEXT NOT NULL DEFAULT '',
    deps TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(deps) AND json_type(deps) = 'array'),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'ready', 'dispatched', 'completed', 'failed', 'cancelled',
            'waiting_user')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    note TEXT,
    kind TEXT,
    fence TEXT CHECK (fence IS NULL OR json_valid(fence)),
    resume_status TEXT,
    UNIQUE (run_id, id)
) STRICT;
INSERT INTO tasks_new (id, run_id, title, spec, deps, status, created_at, updated_at, note)
    SELECT id, run_id, title, spec, deps, status, created_at, updated_at, note FROM tasks;
DELETE FROM sqlite_sequence WHERE name = 'tasks_new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'tasks_new', seq FROM sqlite_sequence
    WHERE name = 'tasks';
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;

ALTER TABLE runs ADD COLUMN contract TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(contract));
ALTER TABLE dispatches ADD COLUMN kind TEXT;
ALTER TABLE dispatches ADD COLUMN slot TEXT;
ALTER TABLE dispatches ADD COLUMN slot_index INTEGER;
ALTER TABLE dispatches ADD COLUMN mode TEXT NOT NULL DEFAULT 'worker'
    CHECK (mode IN ('worker', 'takeover'));
ALTER TABLE dispatches ADD COLUMN base_commit TEXT;
ALTER TABLE dispatches ADD COLUMN workdir TEXT;
ALTER TABLE dispatches ADD COLUMN env TEXT CHECK (env IS NULL OR json_valid(env));
ALTER TABLE dispatches ADD COLUMN bounce_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE dispatches ADD COLUMN verify_started_at INTEGER;
ALTER TABLE dispatches ADD COLUMN pending_report TEXT
    CHECK (pending_report IS NULL OR json_valid(pending_report));
ALTER TABLE dispatches ADD COLUMN promoted INTEGER NOT NULL DEFAULT 0 CHECK (promoted IN (0, 1));
ALTER TABLE dispatches ADD COLUMN promote_allowed INTEGER NOT NULL DEFAULT 0
    CHECK (promote_allowed IN (0, 1));

CREATE TABLE dispatch_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dispatch_id INTEGER NOT NULL REFERENCES dispatches(id),
    round INTEGER NOT NULL,
    check_key TEXT NOT NULL,
    ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
    warning INTEGER NOT NULL CHECK (warning IN (0, 1)),
    exit_code INTEGER,
    duration_ms INTEGER,
    output_tail TEXT,
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX dispatch_checks_dispatch ON dispatch_checks(dispatch_id, id);

CREATE TABLE decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL REFERENCES runs(id),
    status TEXT NOT NULL CHECK (status IN ('open', 'answered', 'cancelled')),
    title TEXT NOT NULL,
    items TEXT NOT NULL CHECK (json_valid(items)),
    answers TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(answers)),
    inbox_id INTEGER,
    message_seq INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX decisions_one_open ON decisions(run_id) WHERE status = 'open';

CREATE TABLE decision_tasks (
    decision_id INTEGER NOT NULL REFERENCES decisions(id),
    task_id INTEGER NOT NULL REFERENCES tasks(id),
    item_index INTEGER NOT NULL,
    PRIMARY KEY (decision_id, task_id, item_index)
) STRICT, WITHOUT ROWID;

-- Preserve wiki batch links while expanding the Inbox kind constraint.
CREATE TABLE inbox_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('notify', 'ticket_blocked', 'ticket_to_me', 'reminder',
        'job_failed', 'job_disabled', 'job_blocked', 'hop_refused', 'env_missing',
        'wiki_batch', 'wiki_conflict', 'bot_memory', 'bot_memory_broken', 'decision')),
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    ticket_id INTEGER,
    job_id INTEGER,
    agenda_id INTEGER,
    message_id INTEGER,
    bot TEXT,
    created_at INTEGER NOT NULL,
    done_at INTEGER,
    decision_id INTEGER REFERENCES decisions(id) ON DELETE SET NULL
) STRICT;
INSERT INTO inbox_new (id, kind, title, body, ticket_id, job_id, agenda_id, message_id, bot,
    created_at, done_at)
    SELECT id, kind, title, body, ticket_id, job_id, agenda_id, message_id, bot,
           created_at, done_at FROM inbox;
DELETE FROM sqlite_sequence WHERE name = 'inbox_new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'inbox_new', seq FROM sqlite_sequence
    WHERE name = 'inbox';
DROP TABLE inbox;
ALTER TABLE inbox_new RENAME TO inbox;
CREATE INDEX inbox_open ON inbox(id) WHERE done_at IS NULL;
";

const SHARED_WIKI_SCHEMA: &str = r"
CREATE TABLE hosts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    public_key BLOB NOT NULL UNIQUE,
    addresses TEXT NOT NULL DEFAULT '[]',
    paired_at INTEGER NOT NULL,
    paired_via TEXT,
    removed_at INTEGER
) STRICT;

CREATE TABLE host_sync (
    host_id TEXT PRIMARY KEY REFERENCES hosts(id),
    tips TEXT NOT NULL DEFAULT '[]',
    last_ok_at INTEGER,
    last_try_at INTEGER,
    retry_at INTEGER,
    backoff_secs INTEGER,
    unreachable_since INTEGER,
    curator_pending_batch INTEGER,
    curator_seen_at INTEGER
) STRICT;
CREATE INDEX host_sync_due ON host_sync(retry_at) WHERE retry_at IS NOT NULL;

ALTER TABLE pair_offers ADD COLUMN role TEXT NOT NULL DEFAULT 'device'
    CHECK (role IN ('device', 'host'));
ALTER TABLE wiki_batches ADD COLUMN handed_over_at INTEGER;

CREATE TABLE wiki_notes_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    source TEXT,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'used', 'dropped', 'forwarded', 'resolved')),
    batch_id INTEGER REFERENCES wiki_batches(id),
    origin_host TEXT,
    origin_id INTEGER,
    UNIQUE (origin_host, origin_id)
) STRICT;
INSERT INTO wiki_notes_new (id, at, actor, source, body, status, batch_id)
    SELECT id, at, actor, source, body, status, batch_id FROM wiki_notes;

CREATE TABLE wiki_raw_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('file', 'url', 'text')),
    name TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'used', 'dropped', 'forwarded', 'resolved')),
    batch_id INTEGER REFERENCES wiki_batches(id),
    origin_host TEXT,
    origin_id INTEGER,
    UNIQUE (origin_host, origin_id)
) STRICT;
INSERT INTO wiki_raw_new (id, path, kind, name, added_at, status, batch_id)
    SELECT id, path, kind, name, added_at, status, batch_id FROM wiki_raw;

CREATE TABLE wiki_changes_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id INTEGER NOT NULL REFERENCES wiki_batches(id),
    path TEXT NOT NULL,
    op TEXT NOT NULL CHECK (op IN ('create', 'update', 'delete')),
    base_hash TEXT,
    content TEXT,
    reason TEXT NOT NULL,
    decision TEXT
        CHECK (decision IS NULL OR decision IN ('applied', 'excluded', 'conflict', 'forwarded')),
    scope TEXT NOT NULL DEFAULT 'shared' CHECK (scope IN ('shared', 'host')),
    host TEXT,
    CHECK ((scope = 'host') = (host IS NOT NULL)),
    CHECK ((base_hash IS NULL) = (op = 'create') AND (content IS NULL) = (op = 'delete')),
    UNIQUE (batch_id, path)
) STRICT;
INSERT INTO wiki_changes_new (id, batch_id, path, op, base_hash, content, reason, decision)
    SELECT id, batch_id, path, op, base_hash, content, reason, decision FROM wiki_changes;

-- Keep historical ID high-water marks even when the largest ID has been deleted.
DELETE FROM sqlite_sequence
    WHERE name IN ('wiki_notes_new', 'wiki_raw_new', 'wiki_changes_new');
INSERT INTO sqlite_sequence (name, seq)
    SELECT name || '_new', seq FROM sqlite_sequence
    WHERE name IN ('wiki_notes', 'wiki_raw', 'wiki_changes');

DROP TABLE wiki_changes;
DROP TABLE wiki_raw;
DROP TABLE wiki_notes;
ALTER TABLE wiki_notes_new RENAME TO wiki_notes;
ALTER TABLE wiki_raw_new RENAME TO wiki_raw;
ALTER TABLE wiki_changes_new RENAME TO wiki_changes;

CREATE INDEX wiki_notes_open ON wiki_notes(id) WHERE status = 'pending';
CREATE INDEX wiki_notes_batch ON wiki_notes(batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX wiki_raw_open ON wiki_raw(id) WHERE status = 'pending';
CREATE INDEX wiki_raw_batch ON wiki_raw(batch_id) WHERE batch_id IS NOT NULL;
";

#[cfg(test)]
mod tests {
    use super::{
        INITIAL_SCHEMA, MIGRATIONS, ORCH_TIERS_VERSION, ORCHESTRATION_SCHEMA, REMOTE_SCHEMA, apply,
    };
    use rusqlite::Connection;

    #[test]
    fn migration_four_preserves_consumed_offers_without_an_owner() -> Result<(), super::StoreError>
    {
        let mut connection = Connection::open_in_memory()?;
        connection.execute_batch(INITIAL_SCHEMA)?;
        connection.execute_batch(ORCHESTRATION_SCHEMA)?;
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

    #[test]
    fn migration_seven_defaults_message_hop_and_wake() -> Result<(), super::StoreError> {
        let mut connection = Connection::open_in_memory()?;
        connection.execute_batch(INITIAL_SCHEMA)?;
        connection.execute_batch(ORCHESTRATION_SCHEMA)?;
        connection.execute_batch(
            "PRAGMA user_version = 2;
             INSERT INTO messages (sender, recipient, type, subject, body, created_at)
                 VALUES ('term:1', 'term:2', 'status', 'old', 'body', 100);",
        )?;
        apply(&mut connection)?;
        let row: (i64, i64) =
            connection.query_row("SELECT hop, wake FROM messages", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })?;
        assert_eq!(row, (0, 1));
        let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
        assert_eq!(Some(version), MIGRATIONS.last().map(|&(latest, _)| latest));
        Ok(())
    }

    #[test]
    fn migrates_bots_home_session_into_bot_sessions() -> Result<(), super::StoreError> {
        let mut connection = Connection::open_in_memory()?;
        connection.pragma_update(None, "foreign_keys", true)?;
        let previous = MIGRATIONS.iter().take_while(|&&(version, _)| version < 9);
        for &(version, sql) in previous {
            connection.execute_batch(sql)?;
            connection.pragma_update(None, "user_version", version)?;
        }
        connection.execute_batch(
            "INSERT INTO bots (name, display_name, role, agent, home, home_session, created_at, archived_at)
                VALUES ('web', 'Web', 'member', 'claude', '/web', 's1', 50, 70),
                       ('api', 'API', 'member', 'codex', '/api', NULL, 51, NULL);
             INSERT INTO inbox (id, kind, title, created_at) VALUES (2, 'notify', 'old', 100);
             INSERT INTO inbox (id, kind, title, created_at) VALUES (7, 'notify', 'removed', 101);
             DELETE FROM inbox WHERE id = 7;",
        )?;
        connection.execute_batch(
            "INSERT INTO wiki_batches (created_at, created_by, inbox_id) VALUES (100, 'sec', 2);",
        )?;
        apply(&mut connection)?;
        apply(&mut connection)?;
        let sessions: i64 =
            connection.query_row("SELECT COUNT(*) FROM bot_sessions", [], |row| row.get(0))?;
        assert_eq!(sessions, 1);
        let session = connection.query_row(
            "SELECT bot_id, agent, session_id, transcript, kind, job_run_id, started_at, last_seen_at
             FROM bot_sessions",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?,
                      row.get(5)?, row.get(6)?, row.get(7)?)),
        )?;
        assert_eq!(
            session,
            (
                1_i64,
                "claude".to_owned(),
                "s1".to_owned(),
                None::<String>,
                "home".to_owned(),
                None::<i64>,
                50_i64,
                50_i64
            )
        );
        let inbox = connection.query_row("SELECT id, kind FROM inbox", [], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })?;
        assert_eq!(inbox, (2_i64, "notify".to_owned()));
        let linked: Option<i64> =
            connection.query_row("SELECT inbox_id FROM wiki_batches", [], |row| row.get(0))?;
        assert_eq!(linked, Some(2));
        let fresh: i64 = connection.query_row(
            "INSERT INTO inbox (kind, title, created_at) VALUES ('bot_memory', 'new', 102) RETURNING id",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(fresh, 8);
        Ok(())
    }

    #[test]
    fn migration_eight_applies_on_v7() -> Result<(), super::StoreError> {
        let mut connection = Connection::open_in_memory()?;
        connection.pragma_update(None, "foreign_keys", true)?;
        for &(version, sql) in MIGRATIONS.iter().filter(|&&(version, _)| version <= 7) {
            connection.execute_batch(sql)?;
            connection.pragma_update(None, "user_version", version)?;
        }
        connection.execute_batch(
            "INSERT INTO inbox (kind, title, created_at) VALUES ('notify', 'old', 100);
             INSERT INTO inbox (kind, title, created_at) VALUES ('reminder', 'kept', 101);
             INSERT INTO inbox (kind, title, created_at) VALUES ('notify', 'gone', 102);
             DELETE FROM inbox WHERE id = 3;",
        )?;
        apply(&mut connection)?;
        let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
        assert_eq!(Some(version), MIGRATIONS.last().map(|&(latest, _)| latest));
        let mut query = connection.prepare("SELECT id, kind FROM inbox ORDER BY id")?;
        let items = query
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<Vec<(i64, String)>>>()?;
        assert_eq!(
            items,
            [(1, "notify".to_owned()), (2, "reminder".to_owned())]
        );
        let sequence: i64 = connection.query_row(
            "SELECT seq FROM sqlite_sequence WHERE name = 'inbox'",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(sequence, 3);
        connection.execute_batch(
            "INSERT INTO inbox (kind, title, created_at) VALUES ('wiki_batch', 'wiki', 103);
             INSERT INTO inbox (kind, title, created_at) VALUES ('wiki_conflict', 'clash', 104);",
        )?;
        let fresh: i64 = connection.query_row(
            "SELECT MIN(id) FROM inbox WHERE kind = 'wiki_batch'",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(fresh, 4, "the id of a deleted item must not be reused");
        connection.execute_batch(
            "INSERT INTO wiki_notes (at, actor, body) VALUES (1, 'me', 'likes tea');
             INSERT INTO wiki_batches (created_at, created_by, inbox_id) VALUES (2, 'sec', 4);",
        )?;
        let second = connection.execute(
            "INSERT INTO wiki_batches (created_at, created_by) VALUES (3, 'sec')",
            [],
        );
        assert!(second.is_err(), "a second pending batch must be refused");
        connection.execute_batch("INSERT INTO kv (key, value) VALUES ('k', 'v');")?;
        let violations: i64 =
            connection.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })?;
        assert_eq!(violations, 0);
        Ok(())
    }

    #[test]
    fn migrates_to_orch_tiers_from_previous_version() -> Result<(), super::StoreError> {
        let mut connection = Connection::open_in_memory()?;
        connection.pragma_update(None, "foreign_keys", true)?;
        let latest = MIGRATIONS.last().expect("latest migration").0;
        for &(version, sql) in MIGRATIONS
            .iter()
            .take_while(|&&(version, _)| version < ORCH_TIERS_VERSION)
        {
            connection.execute_batch(sql)?;
            connection.pragma_update(None, "user_version", version)?;
        }
        connection.execute_batch(
            "INSERT INTO runs (id, coordinator_terminal_id, created_at)
                 VALUES (1, 10, 100);
             INSERT INTO tasks (id, run_id, title, created_at, updated_at, note)
                 VALUES (1, 1, 'task', 100, 100, 'kept'), (12, 1, 'gone', 100, 100, NULL);
             INSERT INTO dispatches (id, run_id, task_id, agent, attempt, status, created_at, updated_at)
                 VALUES (1, 1, 1, 'claude', 1, 'dispatched', 100, 100);
             INSERT INTO inbox (id, kind, title, created_at)
                 VALUES (1, 'wiki_batch', 'kept', 100), (12, 'notify', 'gone', 100);
             INSERT INTO wiki_batches (created_at, created_by, inbox_id) VALUES (100, 'sec', 1);
             DELETE FROM tasks WHERE id = 12;
             DELETE FROM inbox WHERE id = 12;",
        )?;
        apply(&mut connection)?;
        assert_eq!(
            connection.pragma_query_one::<i64>(None, "user_version")?,
            latest
        );
        assert!(connection.pragma_query_one::<bool>(None, "foreign_keys")?);
        let retained: (String, String, String, String) = connection.query_row(
            "SELECT t.title, t.note, d.status, i.title
             FROM dispatches d JOIN tasks t ON t.id = d.task_id
             JOIN wiki_batches w JOIN inbox i ON i.id = w.inbox_id",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )?;
        assert_eq!(
            retained,
            (
                "task".into(),
                "kept".into(),
                "dispatched".into(),
                "kept".into()
            )
        );
        let promote_allowed: bool = connection.query_row(
            "SELECT promote_allowed FROM dispatches WHERE id = 1",
            [],
            |row| row.get(0),
        )?;
        assert!(!promote_allowed);
        assert!(
            connection
                .execute("UPDATE dispatches SET promote_allowed = 2", [])
                .is_err()
        );
        assert_decision_rows(&connection)?;
        let violations: i64 =
            connection.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })?;
        assert_eq!(violations, 0);
        Ok(())
    }

    #[test]
    fn empty_database_migrates_to_latest_version() -> Result<(), super::StoreError> {
        let mut connection = Connection::open_in_memory()?;
        apply(&mut connection)?;
        let version = connection.pragma_query_one::<i64>(None, "user_version")?;
        assert_eq!(version, 13);
        Ok(())
    }

    #[test]
    fn migrates_v11_wiki_rows_to_shared_schema() -> Result<(), super::StoreError> {
        let mut connection = Connection::open_in_memory()?;
        for &(version, sql) in MIGRATIONS.iter().filter(|&&(version, _)| version <= 11) {
            connection.execute_batch(sql)?;
            connection.pragma_update(None, "user_version", version)?;
        }
        connection.pragma_update(None, "foreign_keys", true)?;
        connection.execute_batch(
            "INSERT INTO pair_offers (secret_hash, expires_at) VALUES (zeroblob(32), 99);
             INSERT INTO wiki_batches (id, created_at, created_by) VALUES (1, 1, 'sec');
             INSERT INTO wiki_notes (id, at, actor, body, status, batch_id) VALUES
                (1, 1, 'me', 'first', 'used', 1), (2, 2, 'me', 'second', 'pending', NULL),
                (3, 3, 'me', 'third', 'dropped', 1), (9, 9, 'me', 'deleted', 'pending', NULL);
             DELETE FROM wiki_notes WHERE id = 9;
             INSERT INTO wiki_raw (id, path, kind, name, added_at, status, batch_id) VALUES
                (1, 'raw/one.txt', 'text', 'one', 1, 'used', 1),
                (2, NULL, 'url', 'two', 2, 'pending', NULL);
             INSERT INTO wiki_changes (id, batch_id, path, op, content, reason, decision) VALUES
                (1, 1, 'pages/one.md', 'create', 'one', 'a note', 'applied'),
                (2, 1, 'pages/two.md', 'create', 'two', 'a source', NULL);
             INSERT INTO wiki_change_sources (change_id, note_id, raw_id)
                VALUES (1, 1, NULL), (2, NULL, 1);
             INSERT INTO wiki_dismissals (batch_id, note_id) VALUES (1, 3);",
        )?;

        apply(&mut connection)?;
        assert_eq!(
            connection.pragma_query_one::<i64>(None, "user_version")?,
            13
        );
        assert!(connection.pragma_query_one::<bool>(None, "foreign_keys")?);
        let mut foreign_keys = connection.prepare("PRAGMA foreign_key_check")?;
        assert!(foreign_keys.query([])?.next()?.is_none());

        for (query, count) in [
            ("SELECT COUNT(*) FROM wiki_notes", 3),
            ("SELECT COUNT(*) FROM wiki_raw", 2),
            ("SELECT COUNT(*) FROM wiki_batches", 1),
            ("SELECT COUNT(*) FROM wiki_changes", 2),
            ("SELECT COUNT(*) FROM wiki_change_sources", 2),
            ("SELECT COUNT(*) FROM wiki_dismissals", 1),
            (
                "SELECT COUNT(*) FROM wiki_notes WHERE origin_host IS NULL AND origin_id IS NULL",
                3,
            ),
            (
                "SELECT COUNT(*) FROM wiki_raw WHERE origin_host IS NULL AND origin_id IS NULL",
                2,
            ),
            (
                "SELECT COUNT(*) FROM wiki_batches WHERE handed_over_at IS NULL",
                1,
            ),
            (
                "SELECT COUNT(*) FROM wiki_changes WHERE scope = 'shared' AND host IS NULL",
                2,
            ),
            ("SELECT COUNT(*) FROM pair_offers WHERE role = 'device'", 1),
            (
                "SELECT seq FROM sqlite_sequence WHERE name = 'wiki_notes'",
                9,
            ),
            (
                "SELECT COUNT(*) FROM wiki_changes WHERE decision = 'applied' AND id = 1",
                1,
            ),
        ] {
            assert_eq!(
                connection.query_row(query, [], |row| row.get::<_, i64>(0))?,
                count,
                "{query}"
            );
        }
        Ok(())
    }

    #[test]
    fn migrates_v12_tasks_and_tickets_to_evidence() -> Result<(), super::StoreError> {
        let mut connection = Connection::open_in_memory()?;
        for &(version, sql) in MIGRATIONS.iter().filter(|&&(version, _)| version <= 12) {
            connection.execute_batch(sql)?;
            connection.pragma_update(None, "user_version", version)?;
        }
        connection.execute_batch(
            "INSERT INTO runs (id, coordinator_terminal_id, created_at) VALUES (1, 1, 1);
             INSERT INTO tasks (id, run_id, title, status, created_at, updated_at)
                 VALUES (1, 1, 'done', 'completed', 1, 1);
             INSERT INTO tickets (id, title, status, created_by, created_at, updated_at, closed_at)
                 VALUES (1, 'done', 'done', 'me', 1, 1, 1);",
        )?;

        apply(&mut connection)?;
        assert_eq!(
            connection.pragma_query_one::<i64>(None, "user_version")?,
            13
        );
        for query in [
            "SELECT COUNT(*) FROM tasks WHERE evidence IS NULL",
            "SELECT COUNT(*) FROM tickets WHERE evidence IS NULL",
        ] {
            assert_eq!(
                connection.query_row(query, [], |row| row.get::<_, i64>(0))?,
                1,
                "{query}"
            );
        }
        assert!(
            connection
                .execute("UPDATE tasks SET evidence = 'user'", [])
                .is_err()
        );
        assert!(
            connection
                .execute("UPDATE tickets SET evidence = 'coordinator'", [])
                .is_err()
        );
        assert_eq!(
            connection.execute("UPDATE tasks SET evidence = 'coordinator'", [])?,
            1
        );
        assert_eq!(
            connection.execute("UPDATE tickets SET evidence = 'user'", [])?,
            1
        );
        Ok(())
    }

    fn assert_decision_rows(connection: &Connection) -> Result<(), super::StoreError> {
        connection.execute_batch(
            "INSERT INTO tasks (run_id, title, status, created_at, updated_at)
                 VALUES (1, 'new', 'waiting_user', 101, 101);
             INSERT INTO decisions (run_id, status, title, items, created_at, updated_at)
                 VALUES (1, 'open', 'choose', '[]', 101, 101);
             INSERT INTO inbox (kind, title, created_at, decision_id)
                 VALUES ('decision', 'choose', 101, (SELECT id FROM decisions));",
        )?;
        let duplicate = connection.execute(
            "INSERT INTO decisions (run_id, status, title, items, created_at, updated_at)
                 VALUES (1, 'open', 'duplicate', '[]', 102, 102)",
            [],
        );
        assert!(matches!(
            duplicate,
            Err(rusqlite::Error::SqliteFailure(error, _))
                if error.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE
        ));
        let fresh: (i64, i64) = connection.query_row(
            "SELECT (SELECT id FROM tasks WHERE status = 'waiting_user'),
                    (SELECT id FROM inbox WHERE kind = 'decision')",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        assert_eq!(fresh, (13, 13), "deleted ids must not be reused");
        Ok(())
    }
}
