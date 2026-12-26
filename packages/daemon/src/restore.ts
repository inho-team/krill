import { readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { HostHello, HostSession } from './host/client.js'
import type { SavedSession } from './session-manager.js'
import { readIfExists } from './session-log.js'

/** Information kept with the shell. Used to recover when the saved file is corrupt. */
export type Meta = { sessionId?: string } & Partial<Pick<SavedSession, 'cwd' | 'worktreeId' | 'shell' | 'createdAt'>>

export type RestorePlan = {
  /** Reattach to a live shell. */
  live: { saved: SavedSession; shell: HostSession }[]
  /** It ended while the daemon was gone. */
  exited: { saved: SavedSession; exitCode: number }[]
  /** We thought it was alive, but the host has no trace of it. */
  lost: SavedSession[]
  /** It had already ended before. */
  done: SavedSession[]
  /** The host has it, but our records do not. */
  unknown: HostSession[]
}

export function metaOf(shell: HostSession): Meta {
  if (!shell.meta) return {}
  try {
    return (JSON.parse(shell.meta) as Meta | null) ?? {}
  } catch {
    return {}
  }
}

/** Decides which shell on the current host each saved session is. */
export function planRestore(saved: SavedSession[], hello: HostHello): RestorePlan {
  const plan: RestorePlan = { live: [], exited: [], lost: [], done: [], unknown: [] }
  const taken = new Set<HostSession>()
  for (const s of saved) {
    if (!s.alive) {
      plan.done.push(s)
      continue
    }
    const shell = hello.sessions.find((h) => isSame(s, h, hello.pid))
    if (shell) {
      taken.add(shell)
      plan.live.push({ saved: s, shell })
      continue
    }
    const exited = s.hostPid === hello.pid ? hello.exitedSessions.find((e) => e.ptyId === s.ptyId) : undefined
    if (exited) plan.exited.push({ saved: s, exitCode: exited.exitCode })
    else plan.lost.push(s)
  }
  plan.unknown = hello.sessions.filter((h) => !taken.has(h))
  return plan
}

function isSame(saved: SavedSession, shell: HostSession, hostPid: number): boolean {
  const { sessionId } = metaOf(shell)
  // If it was saved while the shell was starting, or the file is corrupt, the PID is unknown. Match by session id only.
  if (saved.pid === 0) return sessionId === saved.id
  return (
    saved.hostPid === hostPid &&
    saved.ptyId === shell.ptyId &&
    saved.pid === shell.pid &&
    (sessionId === undefined || sessionId === saved.id)
  )
}

/** Reads all session folders. If the information is corrupt, keeps the file and returns a session marked as unknown. */
export function loadSessions(dir: string): SavedSession[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map(({ name }) => {
      const path = join(dir, name, 'session.json')
      try {
        const raw = readIfExists(path)
        const saved = raw && parse(raw)
        if (saved?.id === name) return saved
        if (raw) renameSync(path, `${path}.broken`)
      } catch (e) {
        // Failing to read one file must not block the other sessions.
        if ((e as NodeJS.ErrnoException).code === undefined) throw e
      }
      console.error('Could not read the session information, looking it up on the host')
      const unsure = { pid: 0, hostPid: 0, ptyId: 0, cwd: '', shell: '', createdAt: '', cols: 80, rows: 24 }
      return { id: name, ...unsure, alive: true, gap: true }
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

function parse(raw: Buffer): SavedSession | undefined {
  try {
    const s = JSON.parse(raw.toString('utf8')) as SavedSession | null
    const numbers = [s?.pid, s?.hostPid, s?.ptyId, s?.cols, s?.rows]
    return s && numbers.every(Number.isInteger) && typeof s.createdAt === 'string' ? s : undefined
  } catch {
    return undefined
  }
}
