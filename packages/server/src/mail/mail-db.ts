import { chmodSync, closeSync, existsSync, openSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { MailRow } from '@pitter/protocol'

const FORMAT = 1

export type CachedRow = Omit<MailRow, 'id' | 'accountId'> & { uid: number }
export type Position = { at: number; accountId: string; uid: number }
export type ListedRow = CachedRow & { accountId: string; validity: string }

/**
 * The message list, without texts. It is only a cache: when it cannot be read it is made again,
 * because the originals stay with the mail services.
 */
export class MailDb {
  private readonly db: DatabaseSync

  constructor(private readonly file: string) {
    this.db = this.open()
  }

  /** Starts over when the service renumbered the inbox. */
  useValidity(accountId: string, validity: string): void {
    const saved = this.db.prepare('SELECT validity FROM boxes WHERE account=?').get(accountId)
    if (saved?.validity === validity) return
    this.transaction(() => {
      this.db.prepare('DELETE FROM messages WHERE account=?').run(accountId)
      this.db.prepare('INSERT OR REPLACE INTO boxes(account, validity) VALUES (?,?)').run(accountId, validity)
    })
  }

  synced(accountId: string, at: number): void {
    this.db.prepare('UPDATE boxes SET synced_at=? WHERE account=?').run(at, accountId)
  }

  syncedAt(accountId: string): number | undefined {
    const at = this.db.prepare('SELECT synced_at FROM boxes WHERE account=?').get(accountId)?.synced_at
    return typeof at === 'number' ? at : undefined
  }

  /** Drops what left the inbox, updates unread marks and returns the messages still to be read. */
  match(accountId: string, uids: number[], unread: Set<number>): { missing: number[]; changed: boolean } {
    const known = new Map(
      this.db
        .prepare('SELECT uid, unread FROM messages WHERE account=?')
        .all(accountId)
        .map((r) => [r.uid as number, r.unread === 1]),
    )
    const listed = new Set(uids)
    const remove = this.db.prepare('DELETE FROM messages WHERE account=? AND uid=?')
    const mark = this.db.prepare('UPDATE messages SET unread=? WHERE account=? AND uid=?')
    let changed = false
    this.transaction(() => {
      for (const [uid, was] of known) {
        if (listed.has(uid) && was === unread.has(uid)) continue
        changed = true
        if (listed.has(uid)) mark.run(was ? 0 : 1, accountId, uid)
        else remove.run(accountId, uid)
      }
    })
    return { missing: uids.filter((uid) => !known.has(uid)), changed }
  }

  put(accountId: string, rows: CachedRow[]): void {
    const save = this.db.prepare(`INSERT OR REPLACE INTO messages
      (account, uid, at, name, address, subject, unread, attachments) VALUES (?,?,?,?,?,?,?,?)`)
    this.transaction(() => {
      for (const r of rows)
        save.run(
          accountId,
          r.uid,
          r.at,
          r.from.name,
          r.from.address,
          r.subject,
          r.unread ? 1 : 0,
          r.attachments ? 1 : 0,
        )
    })
  }

  /** Newest first. Continues after `before`, so new mail neither repeats nor skips a row. */
  page(limit: number, accountId?: string, before?: Position): ListedRow[] {
    const { at, accountId: account, uid } = before ?? { at: Number.MAX_SAFE_INTEGER, accountId: '', uid: 0 }
    return this.db
      .prepare(
        `SELECT m.*, b.validity FROM messages m JOIN boxes b ON b.account = m.account
         WHERE (?1 IS NULL OR m.account = ?1) AND (m.at, m.account, m.uid) < (?2, ?3, ?4)
         ORDER BY m.at DESC, m.account DESC, m.uid DESC LIMIT ?5`,
      )
      .all(accountId ?? null, at, account, uid, limit)
      .map((r) => ({
        accountId: r.account as string,
        validity: r.validity as string,
        uid: r.uid as number,
        at: r.at as number,
        from: { name: r.name as string, address: r.address as string },
        subject: r.subject as string,
        unread: r.unread === 1,
        attachments: r.attachments === 1,
      }))
  }

  /** Ages rows out while an account is offline, and drops accounts that no longer exist. */
  prune(before: number, accounts: string[]): void {
    const keep = JSON.stringify(accounts)
    let dropped = false
    this.transaction(() => {
      this.db
        .prepare('DELETE FROM messages WHERE at < ? OR account NOT IN (SELECT value FROM json_each(?))')
        .run(before, keep)
      const gone = this.db.prepare('DELETE FROM boxes WHERE account NOT IN (SELECT value FROM json_each(?))').run(keep)
      dropped = gone.changes > 0
    })
    // The erased pages are only in the log so far. Without this the mail of a removed account stays until the app quits.
    if (dropped) this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  }

  close(): void {
    this.db.close()
  }

  private transaction(work: () => void): void {
    this.db.exec('BEGIN')
    try {
      work()
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  private open(): DatabaseSync {
    if (existsSync(this.file)) {
      let db: DatabaseSync | undefined
      try {
        chmodSync(this.file, 0o600)
        db = this.connect()
        const { user_version: format } = db.prepare('PRAGMA user_version').get()!
        if (format === FORMAT && db.prepare('PRAGMA quick_check').get()!.quick_check === 'ok') return db
      } catch {
        // Broken. It is made again below.
      }
      db?.close()
    }
    for (const tail of ['', '-wal', '-shm']) rmSync(this.file + tail, { force: true })
    closeSync(openSync(this.file, 'w', 0o600))
    const db = this.connect()
    db.exec(`
      CREATE TABLE boxes (account TEXT PRIMARY KEY, validity TEXT NOT NULL, synced_at INTEGER);
      CREATE TABLE messages (
        account TEXT NOT NULL, uid INTEGER NOT NULL, at INTEGER NOT NULL, name TEXT NOT NULL, address TEXT NOT NULL,
        subject TEXT NOT NULL, unread INTEGER NOT NULL, attachments INTEGER NOT NULL, PRIMARY KEY (account, uid)
      ) WITHOUT ROWID;
      CREATE INDEX messages_at ON messages(at DESC, account DESC, uid DESC);
      PRAGMA user_version = ${FORMAT};
    `)
    return db
  }

  private connect(): DatabaseSync {
    const db = new DatabaseSync(this.file)
    try {
      // Deleted subjects must not stay readable in the file.
      db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON')
      return db
    } catch (e) {
      db.close()
      throw e
    }
  }
}
