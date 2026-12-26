import type { GitAction, GitActionResult, GitBranch, GitHistory, GitStatus } from '@pitter/protocol'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'

/** Interval for rereading the state while visible (ms). 5 seconds, same as the tree polling. */
export const GIT_POLL_MS = 5000

export type GitSnapshot = { error?: string; status?: GitStatus; history?: GitHistory; branches?: GitBranch[] }
export type GitView = GitSnapshot & {
  /** Sends an action and rereads the state. On failure, reports through onError and returns false. */
  act(action: GitAction): Promise<GitActionResult | false>
  refresh(): void
}
type Opts = { full?: boolean; poll?: boolean; onError?: (e: unknown) => void }
type WatchOpts = { full?: boolean; poll?: boolean }

/** A state summary that decides whether the commit list and branches must be reread. */
const sigOf = (s: GitStatus) => [s.branch, s.head, s.ahead, s.behind, s.operation].join('\u0000')
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Reads and holds the git state of one worktree.
 * - Drops answers that arrive after disposal (after switching worktrees), and those that arrive after a later read was already applied.
 * - The commit list and branches (full) are reread only when the state summary changed or after an action (polling reads just status).
 * - A polling error is reported once while the same error persists. Skips when the previous poll has not finished or the window is hidden.
 */
function createGitWatcher(client: PitterClient, ref: WorktreeRef | undefined, opts: WatchOpts) {
  let snap: GitSnapshot = {}
  let onError: ((e: unknown) => void) | undefined
  let disposed = false
  let timer: ReturnType<typeof setInterval> | undefined
  let seq = 0
  let applied = 0
  let sig: string | undefined
  let lastError: string | undefined
  let polling = false
  const listeners = new Set<() => void>()
  const load = async (force = false) => {
    if (!ref) return
    const my = ++seq
    try {
      const status = await client.git.status(ref.hostId, ref.worktreeId)
      if (disposed || my < applied) return
      applied = my
      const s = sigOf(status)
      let extra: Pick<GitSnapshot, 'history' | 'branches'> = {}
      if (opts.full && (force || s !== sig || !snap.history)) {
        const [history, branches] = await Promise.all([
          client.git.history(ref.hostId, ref.worktreeId, { limit: 50, all: true }),
          client.git.branches(ref.hostId, ref.worktreeId),
        ])
        if (disposed || my < applied) return
        extra = { history, branches }
      }
      sig = s
      lastError = undefined
      const next = { ...snap, status, ...extra }
      delete next.error
      snap = next
      for (const l of listeners) l()
    } catch (e) {
      if (disposed || my < applied) return
      applied = my
      if (message(e) !== lastError) {
        snap = { ...snap, error: message(e) }
        for (const l of listeners) l()
        lastError = message(e)
        onError?.(e)
      }
    }
  }
  const poll = async () => {
    if (polling || (typeof document !== 'undefined' && document.hidden)) return
    polling = true
    try {
      await load()
    } finally {
      polling = false
    }
  }
  return {
    get: () => snap,
    setOnError(fn: ((e: unknown) => void) | undefined) {
      onError = fn
    },
    subscribe(l: () => void) {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    start() {
      // StrictMode calls start again after dispose on the same watcher.
      disposed = false
      void load()
      if (ref && opts.poll !== false) timer = setInterval(() => void poll(), GIT_POLL_MS)
    },
    dispose() {
      disposed = true
      if (timer) clearInterval(timer)
    },
    refresh: () => void load(),
    async act(action: GitAction): Promise<GitActionResult | false> {
      if (!ref || disposed || snap.error) return false
      try {
        const r = await client.git.act(ref.hostId, ref.worktreeId, action)
        await load(true)
        return r
      } catch (e) {
        if (!disposed) onError?.(e)
        await load(true)
        return false
      }
    },
  }
}

/**
 * The git state of the selected worktree. With full, also reads the commit list and branches (Git panel, Changes screen).
 * Rereads when the worktree changes and drops late answers for the previous one.
 */
export function useGit(client: PitterClient, ref: WorktreeRef | undefined, opts: Opts = {}): GitView {
  const hostId = ref?.hostId
  const worktreeId = ref?.worktreeId
  const { full, poll, onError } = opts
  const watcher = useMemo(
    () =>
      createGitWatcher(client, hostId && worktreeId ? { hostId, worktreeId } : undefined, {
        ...(full !== undefined ? { full } : {}),
        ...(poll !== undefined ? { poll } : {}),
      }),
    [client, hostId, worktreeId, full, poll],
  )
  useEffect(() => watcher.setOnError(onError))
  useEffect(() => {
    watcher.start()
    return () => watcher.dispose()
  }, [watcher])
  const snap = useSyncExternalStore(watcher.subscribe, watcher.get)
  return { ...snap, act: watcher.act, refresh: watcher.refresh }
}
