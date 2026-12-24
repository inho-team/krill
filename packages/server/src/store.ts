import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { DeviceSummary } from '@pitter/protocol'

export type StoredHost = {
  id: string
  name: string
  connection: Record<string, unknown>
  pairedAt: string
  isLocal: boolean
}

export type Store = {
  listHosts(): StoredHost[]
  saveHost(host: StoredHost): void
  deleteHost(id: string): void
  /** 설정 값(JSON). 없으면 fallback. */
  saveDevice(d: DeviceSummary & { tokenHash: string }): void
  findDeviceByHash(tokenHash: string): DeviceSummary | undefined
  touchDevice(id: string, at: number): void
  listDevices(): DeviceSummary[]
  deleteDevice(id: string): void
  getSetting<T>(key: string, fallback: T): T
  setSetting(key: string, value: unknown): void
  /** krill 고유 문서(팀·팀원 등). 만든 순서로 읽는다. */
  listDocs(kind: string): unknown[]
  saveDoc(kind: string, id: string, value: unknown, createdAt: number): void
  deleteDoc(kind: string, id: string): void
  close(): void
}

/** 이름이 krill일 때의 DB를 새 이름으로 복사한다. 쓰다 만 기록이 있으면 함께 옮겨야 SQLite가 되돌린다. */
function adopt(old: string, file: string): void {
  if (existsSync(file) || !existsSync(old)) return
  for (const tail of ['-journal', '-wal']) if (existsSync(old + tail)) copyFileSync(old + tail, file + tail)
  // 본 파일은 마지막에 이름을 바꿔 놓는다. 도중에 꺼지면 다음에 처음부터 다시 복사한다.
  copyFileSync(old, `${file}.next`)
  renameSync(`${file}.next`, file)
}

/** Pitter 고유 상태(SQLite). 지금은 기기 연결 정보만 둔다. 파일 0600, 폴더 0700. */
export function openStore(dataDir: string): Store {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  chmodSync(dataDir, 0o700)
  const file = join(dataDir, 'pitter.db')
  adopt(join(dataDir, 'krill.db'), file)
  if (!existsSync(file)) closeSync(openSync(file, 'w', 0o600))
  chmodSync(file, 0o600)
  const db = new DatabaseSync(file)
  db.exec(`CREATE TABLE IF NOT EXISTS hosts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, connection TEXT NOT NULL, paired_at TEXT NOT NULL, is_local INTEGER NOT NULL
  )`)
  db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  // 이름이 krill일 때의 열쇠를 옮긴다. 새 열쇠가 이미 있으면 그것을 쓴다.
  db.exec(`INSERT OR IGNORE INTO settings (key, value)
    SELECT 'pitter.' || substr(key, 7), value FROM settings WHERE key LIKE 'krill.%'`)
  db.exec("DELETE FROM settings WHERE key LIKE 'krill.%'")
  db.exec(`CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, last_seen_at INTEGER
  )`)
  db.exec(`CREATE TABLE IF NOT EXISTS docs (
    kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (kind, id)
  )`)
  type DeviceRow = { id: string; name: string; created_at: number; last_seen_at: number | null }
  const device = (r: DeviceRow): DeviceSummary => ({
    id: r.id,
    name: r.name,
    createdAt: r.created_at,
    ...(r.last_seen_at !== null ? { lastSeenAt: r.last_seen_at } : {}),
  })
  type Row = { id: string; name: string; connection: string; paired_at: string; is_local: number }
  return {
    listHosts: () =>
      (db.prepare('SELECT * FROM hosts ORDER BY is_local DESC, paired_at').all() as Row[]).map((r) => ({
        id: r.id,
        name: r.name,
        connection: JSON.parse(r.connection) as Record<string, unknown>,
        pairedAt: r.paired_at,
        isLocal: r.is_local === 1,
      })),
    saveHost: (h) => {
      db.prepare('INSERT OR REPLACE INTO hosts (id, name, connection, paired_at, is_local) VALUES (?, ?, ?, ?, ?)').run(
        h.id,
        h.name,
        JSON.stringify(h.connection),
        h.pairedAt,
        h.isLocal ? 1 : 0,
      )
    },
    deleteHost: (id) => {
      db.prepare('DELETE FROM hosts WHERE id = ?').run(id)
    },
    saveDevice: (d) => {
      db.prepare('INSERT INTO devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)').run(
        d.id,
        d.name,
        d.tokenHash,
        d.createdAt,
      )
    },
    findDeviceByHash: (h) => {
      const r = db.prepare('SELECT id, name, created_at, last_seen_at FROM devices WHERE token_hash = ?').get(h) as
        DeviceRow | undefined
      return r ? device(r) : undefined
    },
    touchDevice: (id, at) => {
      db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(at, id)
    },
    listDevices: () =>
      (
        db.prepare('SELECT id, name, created_at, last_seen_at FROM devices ORDER BY created_at').all() as DeviceRow[]
      ).map(device),
    deleteDevice: (id) => {
      db.prepare('DELETE FROM devices WHERE id = ?').run(id)
    },
    getSetting: <T>(key: string, fallback: T): T => {
      const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
      return r ? (JSON.parse(r.value) as T) : fallback
    },
    setSetting: (key, value) => {
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
    },
    listDocs: (kind) =>
      (
        db.prepare('SELECT value FROM docs WHERE kind = ? ORDER BY created_at, id').all(kind) as { value: string }[]
      ).map((r) => JSON.parse(r.value) as unknown),
    saveDoc: (kind, id, value, createdAt) => {
      db.prepare('INSERT OR REPLACE INTO docs (kind, id, value, created_at) VALUES (?, ?, ?, ?)').run(
        kind,
        id,
        JSON.stringify(value),
        createdAt,
      )
    },
    deleteDoc: (kind, id) => {
      db.prepare('DELETE FROM docs WHERE kind = ? AND id = ?').run(kind, id)
    },
    close: () => db.close(),
  }
}
