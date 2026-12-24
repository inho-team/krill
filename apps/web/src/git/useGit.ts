import type { GitAction, GitActionResult, GitBranch, GitHistory, GitStatus } from '@pitter/protocol'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'

/** 보이는 동안 상태를 다시 읽는 간격(ms). 트리 폴링과 같은 5초. */
export const GIT_POLL_MS = 5000

export type GitSnapshot = { error?: string; status?: GitStatus; history?: GitHistory; branches?: GitBranch[] }
export type GitView = GitSnapshot & {
  /** 동작을 보내고 상태를 다시 읽는다. 실패하면 onError로 알리고 false. */
  act(action: GitAction): Promise<GitActionResult | false>
  refresh(): void
}
type Opts = { full?: boolean; poll?: boolean; onError?: (e: unknown) => void }
type WatchOpts = { full?: boolean; poll?: boolean }

/** 커밋 목록·브랜치를 다시 읽어야 하는지 가르는 상태 요약. */
const sigOf = (s: GitStatus) => [s.branch, s.head, s.ahead, s.behind, s.operation].join('\u0000')
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * 워크트리 하나의 git 상태를 읽고 들고 있다.
 * - 버린 뒤(워크트리를 바꾼 뒤)에 온 답과, 더 늦게 시작한 읽기가 이미 반영된 뒤에 온 답은 버린다.
 * - 커밋 목록·브랜치(full)는 상태 요약이 바뀌었거나 동작을 한 뒤에만 다시 읽는다(폴링은 status 하나).
 * - 폴링 오류는 같은 오류가 이어지는 동안 한 번만 알린다. 앞 폴링이 끝나지 않았거나 창이 가려져 있으면 건너뛴다.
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
      // StrictMode는 같은 watcher로 dispose 뒤 start를 다시 부른다.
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
 * 고른 워크트리의 git 상태. full이면 커밋 목록과 브랜치도 읽는다(Git 패널·Changes 화면).
 * 워크트리가 바뀌면 새로 읽고, 이전 워크트리의 늦은 답은 버린다.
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
