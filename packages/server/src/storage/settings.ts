import type { DatabaseSync } from 'node:sqlite'
import type { Store } from '../store.js'
export function settings(db: DatabaseSync): Pick<Store, 'getSetting' | 'setSetting'> {
  return {
    getSetting: <T>(key: string, fallback: T): T => {
      const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
      return r ? (JSON.parse(r.value) as T) : fallback
    },
    setSetting: (key, value) => {
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
    },
  }
}
