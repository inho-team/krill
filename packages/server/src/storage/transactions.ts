import type { DatabaseSync } from 'node:sqlite'

/** 같은 연결의 동기 작업만 묶는다. 커밋에 성공해야 화면과 메모리에 반영한다. */
export function transactions(db: DatabaseSync) {
  let pending: (() => void)[] | undefined
  return {
    transaction(write: () => undefined, restore?: () => void) {
      if (pending) throw new Error('트랜잭션을 중첩할 수 없습니다.')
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
