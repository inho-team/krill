import { readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { HostHello, HostSession } from './host/client.js'
import type { SavedSession } from './session-manager.js'
import { readIfExists } from './session-log.js'

/** 셸에 함께 맡겨 두는 정보. 저장 파일이 깨졌을 때 되살리는 데 쓴다. */
export type Meta = { sessionId?: string } & Partial<Pick<SavedSession, 'cwd' | 'worktreeId' | 'shell' | 'createdAt'>>

export type RestorePlan = {
  /** 살아 있는 셸에 다시 붙는다. */
  live: { saved: SavedSession; shell: HostSession }[]
  /** 데몬이 없는 동안 끝났다. */
  exited: { saved: SavedSession; exitCode: number }[]
  /** 살아 있는 줄 알았는데 호스트에 흔적이 없다. */
  lost: SavedSession[]
  /** 전부터 끝나 있었다. */
  done: SavedSession[]
  /** 호스트에는 있는데 우리 기록에 없다. */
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

/** 저장해 둔 세션이 지금 호스트의 어느 셸인지 정한다. */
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
  // 셸을 띄우는 중에 저장했거나 파일이 깨졌으면 PID를 모른다. 세션 id로만 맞춘다.
  if (saved.pid === 0) return sessionId === saved.id
  return (
    saved.hostPid === hostPid &&
    saved.ptyId === shell.ptyId &&
    saved.pid === shell.pid &&
    (sessionId === undefined || sessionId === saved.id)
  )
}

/** 세션 폴더를 모두 읽는다. 정보가 깨졌으면 파일을 남겨 두고 모른다고 표시한 세션을 준다. */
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
        // 파일 하나를 못 읽는다고 다른 세션까지 막지 않는다.
        if ((e as NodeJS.ErrnoException).code === undefined) throw e
      }
      console.error('세션 정보를 읽지 못해 호스트에서 찾는다')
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
