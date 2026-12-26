import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The runtime and app to use now. This is current.json in the install folder. */
export type Current = {
  runtime: string
  app: string
  /** The app to go back to if the new version does not start. The launcher clears it once the new one has run well for a while. */
  previous?: string
  /** The runtime to go back to with previous. If missing, uses the one the launcher remembers or the current one. */
  previousRuntime?: string
  stopped?: boolean
  /** When the install command stopped it to replace the launcher (ms). The user did not stop it, so if this is old, treat it as interrupted and start again. */
  replacing?: number
}

/** Used as folder names, so accept only values that cannot point to another folder. */
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-z][0-9a-z.-]{0,39}$/.test(v)

function isCurrent(v: unknown): v is Current {
  const c = v as Partial<Record<keyof Current, unknown>> | null
  return (
    isId(c?.runtime) &&
    isId(c.app) &&
    (c.previous === undefined || isId(c.previous)) &&
    (c.previousRuntime === undefined || isId(c.previousRuntime)) &&
    (c.stopped === undefined || typeof c.stopped === 'boolean') &&
    (c.replacing === undefined || typeof c.replacing === 'number')
  )
}

/** undefined if missing, corrupt or unreadable right now. */
export function readCurrent(root: string): Current | undefined {
  try {
    const saved: unknown = JSON.parse(readFileSync(join(root, 'current.json'), 'utf8'))
    return isCurrent(saved) ? saved : undefined
  } catch {
    return undefined
  }
}

export function writeCurrent(root: string, current: Current): void {
  if (!isCurrent(current)) throw new Error('This value cannot be written to current.json')
  const path = join(root, 'current.json')
  mkdirSync(root, { recursive: true })
  writeFileSync(`${path}.${process.pid}.tmp`, JSON.stringify(current), { mode: 0o600 })
  rename(`${path}.${process.pid}.tmp`, path)
}

/** Longer than the longest time it takes to end the launcher and register the task. */
const REPLACING_MS = 120_000

/** Makes it ready to start and reports whether it may. false if the user stopped it or the install command is replacing it now. */
export function resume(root: string): boolean {
  if (!readCurrent(root)?.stopped) return true
  let on = false
  changeCurrent(root, (now) => {
    on = !now?.stopped || (now.replacing !== undefined && Math.abs(Date.now() - now.replacing) > REPLACING_MS)
    if (!on || !now?.stopped) return undefined
    const { stopped: _stopped, replacing: _replacing, ...current } = now
    return current
  })
  return on
}

/** The lock is held only while reading and writing one file. If it is older than this, the process holding it was killed. */
const LOCK_STALE_MS = 5000
const LOCK_POLL_MS = 25

/** Keeps the launcher, daemon and install command from cutting in during the read-modify-write. Nothing is written if change returns undefined. */
export function changeCurrent(root: string, change: (now: Current | undefined) => Current | undefined): void {
  mkdirSync(root, { recursive: true })
  const lock = join(root, 'current.lock')
  takeLock(lock)
  try {
    const next = change(readCurrent(root))
    if (next) writeCurrent(root, next)
  } finally {
    remove(lock)
  }
}

function takeLock(lock: string): void {
  for (const until = Date.now() + 2 * LOCK_STALE_MS; ; pause(LOCK_POLL_MS)) {
    try {
      return closeSync(openSync(lock, 'wx', 0o600))
    } catch (e) {
      // Windows reports a file being deleted as EPERM or EACCES. If the folder really is not writable, waiting will not help.
      if (!['EEXIST', 'EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '') || Date.now() > until)
        throw e
      if (isStale(lock)) remove(lock)
    }
  }
}

function isStale(lock: string): boolean {
  try {
    return Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS
  } catch {
    return false
  }
}

function remove(path: string): void {
  try {
    unlinkSync(path)
  } catch {
    // Already gone, or something is scanning it. If it stays, it is treated as a stale lock and deleted.
  }
}

const pause = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** On Windows it cannot be replaced for a moment while something reads or scans it. Retry for up to 0.5 seconds. */
export function rename(from: string, to: string): void {
  for (let tries = 0; ; tries++) {
    try {
      return renameSync(from, to)
    } catch (e) {
      if (tries >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
      pause(25)
    }
  }
}
