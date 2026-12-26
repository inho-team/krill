import type { DatabaseSync } from 'node:sqlite'

/** Groups only synchronous work on the same connection. The screen and memory are updated only once the commit succeeds. */
export function transactions(db: DatabaseSync) {
  let pending: (() => void)[] | undefined
  return {
    transaction(write: () => undefined, restore?: () => void) {
      if (pending) throw new Error('Transactions cannot be nested.')
      db.exec('BEGIN IMMEDIATE')
      const actions: (() => void)[] = []
      pending = actions
      try {
        write()
        db.exec('COMMIT')
      } catch (error) {
        restore?.()
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      } finally {
        pending = undefined
      }
      for (const action of actions) action()
    },
    afterCommit(action: () => void) {
      if (pending) pending.push(action)
      else action()
    },
  }
}
