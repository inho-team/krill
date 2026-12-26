import type { DatabaseSync } from 'node:sqlite'

// Version 0 is a DB that used docs, or a new empty DB. Keep released steps and only add the next one.
function version1(db: DatabaseSync) {
  function move(kind: string, table: string, columns = '') {
    db.exec(`CREATE TABLE ${table} (
      id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL${columns}
    )`)
    db.prepare(`INSERT INTO ${table}(id,value,created_at) SELECT id,value,created_at FROM docs WHERE kind=?`).run(kind)
    db.prepare('DELETE FROM docs WHERE kind=?').run(kind)
  }
  db.exec(`CREATE TABLE IF NOT EXISTS hosts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, connection TEXT NOT NULL, paired_at TEXT NOT NULL, is_local INTEGER NOT NULL
  )`)
  db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  db.exec(`CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, last_seen_at INTEGER
  )`)
  db.exec(`CREATE TABLE IF NOT EXISTS docs (
    kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (kind, id)
  )`)

  move('team', 'teams', `, lead_id TEXT GENERATED ALWAYS AS (json_extract(value, '$.leadId')) VIRTUAL`)
  move('member', 'members', `, name TEXT GENERATED ALWAYS AS (json_extract(value, '$.name')) VIRTUAL`)
  move(
    'ticket',
    'tickets',
    `, number INTEGER GENERATED ALWAYS AS (json_extract(value, '$.number')) VIRTUAL, assignee_id TEXT GENERATED ALWAYS AS (json_extract(value, '$.assigneeId')) VIRTUAL, status TEXT GENERATED ALWAYS AS (json_extract(value, '$.status')) VIRTUAL`,
  )
  move('counter', 'counters', `, next INTEGER GENERATED ALWAYS AS (json_extract(value, '$.next')) VIRTUAL`)
  move(
    'workflow',
    'workflows',
    `, scope TEXT GENERATED ALWAYS AS (json_extract(value, '$.scope')) VIRTUAL, owner_id TEXT GENERATED ALWAYS AS (json_extract(value, '$.ownerId')) VIRTUAL`,
  )
  move(
    'workflowRun',
    'workflow_runs',
    `, workflow_id TEXT GENERATED ALWAYS AS (json_extract(value, '$.workflowId')) VIRTUAL, status TEXT GENERATED ALWAYS AS (json_extract(value, '$.status')) VIRTUAL`,
  )
  move(
    'note',
    'notes',
    `, host_id TEXT GENERATED ALWAYS AS (json_extract(value, '$.hostId')) VIRTUAL, worktree_id TEXT GENERATED ALWAYS AS (json_extract(value, '$.worktreeId')) VIRTUAL`,
  )
  move(
    'task',
    'tasks',
    `, state TEXT GENERATED ALWAYS AS (json_extract(value, '$.state')) VIRTUAL, host_id TEXT GENERATED ALWAYS AS (json_extract(value, '$.hostId')) VIRTUAL`,
  )
  move('assistant', 'assistant')
  move('assistant-home', 'assistant_home')
  move('daemon', 'daemons')
  move('computer-link', 'computer_links')
  move('cli-device', 'cli_devices')
  move('cli-terminal', 'cli_terminals')
  move('pushSub', 'push_subscriptions')
  move('device-lock', 'device_locks')

  // Leave unknown documents in the original.
  if (!db.prepare('SELECT 1 FROM docs LIMIT 1').get()) db.exec('DROP TABLE docs')
}

// Tools made by bots, and their versions. A version's file contents live in the version's row.
function version2(db: DatabaseSync) {
  for (const table of ['bot_tools', 'bot_tool_versions'])
    db.exec(`CREATE TABLE ${table} (
      id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
    )`)
}

// List of video jobs.
function version3(db: DatabaseSync) {
  db.exec(`CREATE TABLE video_jobs (
    id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
  )`)
}

// Connection list, locked secrets, and confirmed host keys.
function version4(db: DatabaseSync) {
  for (const table of ['connections', 'connection_secrets', 'connection_host_keys'])
    db.exec(`CREATE TABLE ${table} (
      id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
    )`)
}

// List of 3D scenes and versions. The files live in scenes in the data folder.
function version5(db: DatabaseSync) {
  db.exec(`CREATE TABLE scenes (
    id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
  )`)
}

// Questions asked of the knowledge base, and the answers.
function version6(db: DatabaseSync) {
  db.exec(`CREATE TABLE knowledge_answers (
    id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
  )`)
}

// Records of chats stopped or closed by a command.
function version7(db: DatabaseSync) {
  db.exec(`CREATE TABLE session_marks (
    id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
  )`)
}

// Transfers to and from saved servers, and the list of files to move.
function version8(db: DatabaseSync) {
  for (const table of ['transfers', 'transfer_plans'])
    db.exec(`CREATE TABLE ${table} (
      id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
    )`)
}

// Mail accounts and their locked app passwords. The message list is a cache in mail.db.
function version9(db: DatabaseSync) {
  for (const table of ['mail_accounts', 'mail_secrets'])
    db.exec(`CREATE TABLE ${table} (
      id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
    )`)
}

const migrations = [version1, version2, version3, version4, version5, version6, version7, version8, version9]
export function migrate(db: DatabaseSync) {
  const version = Number(db.prepare('PRAGMA user_version').get()!.user_version)
  if (version > migrations.length || version < 0) throw new Error(`Unsupported Pitter DB version. (${version})`)
  for (let i = version; i < migrations.length; i++) {
    migrations[i]!(db)
    db.exec(`PRAGMA user_version = ${i + 1}`)
  }
  // Move keys from when the name was krill. If a new key already exists, use that.
  db.exec(`INSERT OR IGNORE INTO settings (key, value)
    SELECT 'pitter.' || substr(key, 7), value FROM settings WHERE key LIKE 'krill.%'`)
  db.exec("DELETE FROM settings WHERE key LIKE 'krill.%'")
}
