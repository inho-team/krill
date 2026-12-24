import type { GitStatus, ReviewCheck, ReviewStatus } from '@pitter/protocol'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'
import { current, stateOf } from './checks.js'

/** 검사가 도는 동안 다시 읽는 간격(ms). */
export const CHECKS_POLL_MS = 60_000
/** 새 커밋을 올렸거나 다시 실행한 뒤, 검사가 시작되기를 기다리며 읽는 횟수. */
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

/** 패널을 닫았다 열 때 먼저 보일, 마지막으로 읽은 것. */
const last = new WeakMap<PitterClient, Map<string, Seen>>()

function createReviewWatcher(client: PitterClient, hostId: string, worktreeId: string) {
  const key = JSON.stringify([hostId, worktreeId])
  const kept = last.get(client) ?? new Map<string, Seen>()
  last.set(client, kept)
  let snap: Snapshot = { ...kept.get(key), loading: true }
  let run = 0
  let waits = WAITS
  /** 다시 실행했다. 끝난 결과는 다시 돌기 전의 것일 수 있다. */
  let rerun = false
  let polling = false
  /** 모두 push한 브랜치의 커밋. PR의 커밋도 곧 이것이 된다. */
  let pushed: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  /** 창이 가려져 미룬 읽기가 있다. */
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
      // 도는 검사를 보던 중이면 한 번 못 읽었다고 멈추지 않는다.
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
    /** 브랜치나 커밋이 바뀌었다. */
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
    /** 다시 실행한 뒤: 새 검사가 보일 때까지 읽는다. */
    restarted() {
      waits = WAITS
      rerun = true
      return load(true)
    },
  }
}

/**
 * 워크트리 브랜치의 PR과 검사. 화면에 있는 동안만 읽는다.
 * 브랜치나 커밋이 바뀌면 다시 읽고, 도는 검사가 있을 때만 60초마다 읽는다. 창이 가려지면 보일 때까지 미룬다.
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
