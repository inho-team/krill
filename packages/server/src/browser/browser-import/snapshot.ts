import { constants } from 'node:fs'
import { copyFile, mkdtemp, open, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ImportError } from './error.js'

const TRIES = 5
const HOT_JOURNAL = 'd9d505f920a163d7'

const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'
const mark = async (path: string) => {
  try {
    const s = await stat(path, { bigint: true })
    return `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`
  } catch (e) {
    if (missing(e)) return undefined
    throw e
  }
}
/** With an unfinished transaction, the main file alone is not consistent. */
const isHot = async (db: string) => {
  const f = await open(`${db}-journal`).catch((e: unknown) => {
    if (missing(e)) return undefined
    throw e
  })
  if (!f) return false
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(8), 0, 8, 0)
    return bytesRead === 8 && buffer.toString('hex') === HOT_JOURNAL
  } finally {
    await f.close()
  }
}

const COPIES = 'pitter-import-'
const running = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

/** Deletes copies left by an app that was killed during an import. Those of another running Pitter are left alone. */
export async function sweepCopies(dir = tmpdir()): Promise<void> {
  for (const name of await readdir(dir).catch(() => [])) {
    const pid = name.startsWith(COPIES) ? /^(\d+)-/.exec(name.slice(COPIES.length))?.[1] : undefined
    if (pid && !running(Number(pid))) await rm(join(dir, name), { recursive: true, force: true }).catch(() => {})
  }
}

/** Copies a SQLite file that another browser is using to a temporary folder, reads it, and deletes the copy. */
export async function readCopy<T>(path: string, read: (db: DatabaseSync) => T): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), `${COPIES}${process.pid}-`))
  const copy = join(dir, basename(path))
  try {
    for (let i = 0; ; i++) {
      if (i === TRIES) throw new ImportError('busy')
      const before = [await mark(path), await mark(`${path}-wal`)]
      if (!before[0]) throw new ImportError('empty')
      if (await isHot(path)) continue
      await rm(`${copy}-wal`, { force: true })
      await copyFile(path, copy, constants.COPYFILE_FICLONE)
      if (before[1])
        await copyFile(`${path}-wal`, `${copy}-wal`, constants.COPYFILE_FICLONE).catch((e: unknown) => {
          if (!missing(e)) throw e
        })
      if ((await mark(path)) === before[0] && (await mark(`${path}-wal`)) === before[1] && !(await isHot(path))) break
    }
    const db = new DatabaseSync(copy, { readOnly: true })
    try {
      return read(db)
    } finally {
      db.close()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
