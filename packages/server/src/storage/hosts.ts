import type { DatabaseSync } from 'node:sqlite'
import type { Store } from '../store.js'
export function hosts(db: DatabaseSync): Pick<Store, 'listHosts' | 'saveHost' | 'deleteHost'> {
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
  }
}
