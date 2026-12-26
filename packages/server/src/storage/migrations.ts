import type { DatabaseSync } from 'node:sqlite'

// 버전 0은 docs를 쓰던 DB와 새 빈 DB다. 배포한 단계는 유지하고 다음 단계만 추가한다.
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

  // 알 수 없는 문서는 원본에 둔다.
  if (!db.prepare('SELECT 1 FROM docs LIMIT 1').get()) db.exec('DROP TABLE docs')
}

// 봇이 만든 도구와 판. 판의 파일 내용은 판의 행에 둔다.
function version2(db: DatabaseSync) {
  for (const table of ['bot_tools', 'bot_tool_versions'])
    db.exec(`CREATE TABLE ${table} (
      id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
    )`)
}

// 영상 작업 목록.
function version3(db: DatabaseSync) {
  db.exec(`CREATE TABLE video_jobs (
    id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
  )`)
}

// 연결 목록과 잠근 비밀값, 확인한 호스트 키.
function version4(db: DatabaseSync) {
  for (const table of ['connections', 'connection_secrets', 'connection_host_keys'])
    db.exec(`CREATE TABLE ${table} (
      id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
    )`)
}

// 3D 장면과 판의 목록. 파일은 데이터 폴더의 scenes에 둔다.
function version5(db: DatabaseSync) {
  db.exec(`CREATE TABLE scenes (
    id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
  )`)
}

// 지식에 물은 질문과 답.
function version6(db: DatabaseSync) {
  db.exec(`CREATE TABLE knowledge_answers (
    id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
  )`)
}

// 명령으로 채팅을 멈추거나 닫은 기록.
function version7(db: DatabaseSync) {
  db.exec(`CREATE TABLE session_marks (
    id TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at INTEGER NOT NULL
  )`)
}

// 저장한 서버와 주고받는 전송과, 옮길 파일의 목록.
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
  if (version > migrations.length || version < 0) throw new Error(`지원하지 않는 Pitter DB 버전입니다. (${version})`)
  for (let i = version; i < migrations.length; i++) {
    migrations[i]!(db)
    db.exec(`PRAGMA user_version = ${i + 1}`)
  }
  // 이름이 krill일 때의 열쇠를 옮긴다. 새 열쇠가 이미 있으면 그것을 쓴다.
  db.exec(`INSERT OR IGNORE INTO settings (key, value)
    SELECT 'pitter.' || substr(key, 7), value FROM settings WHERE key LIKE 'krill.%'`)
  db.exec("DELETE FROM settings WHERE key LIKE 'krill.%'")
}
