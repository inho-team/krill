import { hosts } from './storage/hosts.js'
import { devices } from './storage/devices.js'
import { settings } from './storage/settings.js'
import { repositories } from './storage/repositories.js'
import { migrate } from './storage/migrations.js'
import { transactions } from './storage/transactions.js'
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

export type Store = ReturnType<typeof repositories> &
  ReturnType<typeof transactions> & {
    listHosts(): StoredHost[]
    saveHost(host: StoredHost): void
    deleteHost(id: string): void
    saveDevice(d: DeviceSummary & { tokenHash: string }): void
    findDeviceByHash(tokenHash: string): DeviceSummary | undefined
    touchDevice(id: string, at: number): void
    listDevices(): DeviceSummary[]
    deleteDevice(id: string): void
    getSetting<T>(key: string, fallback: T): T
    setSetting(key: string, value: unknown): void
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

/** Pitter 고유 상태(SQLite). 파일 0600, 폴더 0700. */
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
