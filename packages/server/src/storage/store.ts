import { hosts } from './hosts.js'
import { devices } from './devices.js'
import { settings } from './settings.js'
import { repositories } from './repositories.js'
import { migrate } from './migrations.js'
import { transactions } from './transactions.js'
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Store } from './types.js'

export type { Store, StoredHost } from './types.js'

/** Copies the DB from when the name was krill to the new name. If there is an unfinished journal it must move too, so SQLite can roll it back. */
function adopt(old: string, file: string): void {
  if (existsSync(file) || !existsSync(old)) return
  for (const tail of ['-journal', '-wal']) if (existsSync(old + tail)) copyFileSync(old + tail, file + tail)
  // The main file is renamed into place last. If it stops midway, the next run copies everything again from the start.
  copyFileSync(old, `${file}.next`)
  renameSync(`${file}.next`, file)
}

/** Pitter's own state (SQLite). File 0600, folder 0700. */
export function openStore(dataDir: string): Store {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  chmodSync(dataDir, 0o700)
  const file = join(dataDir, 'pitter.db')
  adopt(join(dataDir, 'krill.db'), file)
  if (!existsSync(file)) closeSync(openSync(file, 'w', 0o600))
  chmodSync(file, 0o600)
  const db = new DatabaseSync(file)
  const tx = transactions(db)
  try {
    // Overwrites deleted rows. Otherwise a removed password or address stays readable in free pages.
    db.exec('PRAGMA secure_delete = ON')
    tx.transaction(() => {
      migrate(db)
    })
    const tables = repositories(db)
    return {
      ...hosts(db),
      ...devices(db, tables, tx),
      ...settings(db),
      ...tables,
      ...tx,
      close: () => db.close(),
    }
  } catch (error) {
    db.close()
    throw error
  }
}
