import type { GitStatus, ReviewCheck, ReviewStatus } from '@pitter/protocol'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'
import { current, stateOf } from './checks.js'

/** Reread interval while checks are running (ms). */
export const CHECKS_POLL_MS = 60_000
/** How many reads to wait for checks to start after pushing a commit or rerunning. */
const WAITS = 5

type Seen = { status: ReviewStatus; checks: ReviewCheck[] }
type Snapshot = Partial<Seen> & { error?: string; loading: boolean }

const isOpen = (s: ReviewStatus) => s.pr?.state === 'open' || s.pr?.state === 'draft'
export const askOf = (worktree: string, pr: NonNullable<ReviewStatus['pr']>) => ({
  worktree,
  number: pr.number,
  ...(pr.repo ? { repo: pr.repo } : {}),
  ...(pr.head ? { head: pr.head } : {}),
})

/** The last read result, shown first when the panel is reopened. */
const last = new WeakMap<PitterClient, Map<string, Seen>>()

function createReviewWatcher(client: PitterClient, hostId: string, worktreeId: string) {
  const key = JSON.stringify([hostId, worktreeId])
  const kept = last.get(client) ?? new Map<string, Seen>()
  last.set(client, kept)
  let snap: Snapshot = { ...kept.get(key), loading: true }
  let run = 0
  let waits = WAITS
  /** Rerun was requested. A finished result may be from before the rerun. */
  let rerun = false
  let polling = false
  /** The commit of a fully pushed branch. The PR's commit will soon be this one too. */
  let pushed: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  /** A read was put off because the window was hidden. */
  let due = false
  const listeners = new Set<() => void>()
  const set = (next: Snapshot) => {
    snap = next
    for (const l of listeners) l()
  }
  const stop = () => {
    clearTimeout(timer)
    due = false
  }
  const tick = () => {
    due = document.hidden
    if (!due) void load(true)
  }
  const shown = () => {
    if (due) tick()
  }

  const load = async (fresh: boolean) => {
    const my = ++run
    stop()
    set({ ...snap, loading: true })
    try {
      const status = await client.review.status(hostId, worktreeId, fresh)
      const checks =
        status.pr && isOpen(status)
          ? (await client.review.checks(hostId, askOf(worktreeId, status.pr), fresh)).checks
          : []
      if (my !== run) return
      const now = current(checks)
      const running = now.some((c) => stateOf(c) === 'running')
      const old = !!status.pr?.head && !!pushed && status.pr.head !== pushed
      const soon = isOpen(status) && waits-- > 0 && (!now.length || old || rerun)
      if (running) {
        waits = 0
        rerun = false
      }
      polling = running || soon
      kept.set(key, { status, checks })
      set({ status, checks, loading: false })
    } catch (e) {
      if (my !== run) return
      // If running checks were being watched, does not stop because of one failed read.
      set({ ...snap, loading: false, error: e instanceof Error ? e.message : String(e) })
    }
    if (polling) timer = setTimeout(tick, CHECKS_POLL_MS)
  }

  return {
    get: () => snap,
    subscribe(l: () => void) {
      listeners.add(l)
      document.addEventListener('visibilitychange', shown)
      return () => {
        listeners.delete(l)
        document.removeEventListener('visibilitychange', shown)
      }
    },
    /** The branch or commit changed. */
    start(head: string | null) {
      pushed = head
      waits = WAITS
      rerun = false
      polling = false
      void load(false)
    },
    dispose() {
      run++
      stop()
    },
    refresh: () => load(true),
    /** After a rerun: reads until the new checks appear. */
    restarted() {
      waits = WAITS
      rerun = true
      return load(true)
    },
  }
}

/**
 * The PR and checks of the worktree branch. Read only while on screen.
 * Rereads when the branch or commit changes, and every 60 seconds only while checks run. Put off while the window is hidden.
 */
export function useReview(client: PitterClient, { hostId, worktreeId }: WorktreeRef, git: GitStatus) {
  const watcher = useMemo(() => createReviewWatcher(client, hostId, worktreeId), [client, hostId, worktreeId])
  const pushed = git.hasUpstream && !git.ahead && !git.behind ? git.head : null
  const sig = [git.branch, git.head, git.hasUpstream, git.ahead, git.behind, git.changes.length > 0].join('\u0000')
  useEffect(() => {
    watcher.start(pushed)
    return () => watcher.dispose()
  }, [watcher, pushed, sig])
  const snap = useSyncExternalStore(watcher.subscribe, watcher.get)
  return { ...snap, refresh: watcher.refresh, restarted: watcher.restarted }
}
