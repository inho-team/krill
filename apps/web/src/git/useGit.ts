import type { GitAction, GitActionResult, GitBranch, GitHistory, GitStatus } from '@krill/protocol'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { KrillClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'

/** 보이는 동안 상태를 다시 읽는 간격(ms). 트리 폴링과 같은 5초. */
export const GIT_POLL_MS = 5000

export type GitSnapshot = { status?: GitStatus; history?: GitHistory; branches?: GitBranch[] }
export type GitView = GitSnapshot & {
  /** 동작을 보내고 상태를 다시 읽는다. 실패하면 onError로 알리고 false. */
  act(action: GitAction): Promise<GitActionResult | false>
  refresh(): void
}
type Opts = { full?: boolean; poll?: boolean; onError?: (e: unknown) => void }
type WatchOpts = { full?: boolean; poll?: boolean; errors: { current: ((e: unknown) => void) | undefined } }

/** 워크트리 하나의 git 상태를 읽고 들고 있다. 버린 뒤에 온 답은 무시한다(워크트리를 바꾼 경우). */
function createGitWatcher(client: KrillClient, ref: WorktreeRef | undefined, opts: WatchOpts) {
  let snap: GitSnapshot = {}
  let disposed = false
  let timer: ReturnType<typeof setInterval> | undefined
  const listeners = new Set<() => void>()
  const load = async () => {
    if (!ref) return
    try {
      const [status, history, branches] = await Promise.all([
        client.git.status(ref.hostId, ref.worktreeId),
        opts.full ? client.git.history(ref.hostId, ref.worktreeId, { limit: 50, all: true }) : undefined,
        opts.full ? client.git.branches(ref.hostId, ref.worktreeId) : undefined,
      ])
      if (disposed) return
      snap = { status, ...(history ? { history } : {}), ...(branches ? { branches } : {}) }
      for (const l of listeners) l()
    } catch (e) {
      if (!disposed) opts.errors.current?.(e)
    }
  }
  return {
    get: () => snap,
    subscribe(l: () => void) {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    start() {
      void load()
      if (ref && opts.poll !== false) timer = setInterval(() => void load(), GIT_POLL_MS)
    },
    dispose() {
      disposed = true
      if (timer) clearInterval(timer)
    },
    refresh: () => void load(),
    async act(action: GitAction): Promise<GitActionResult | false> {
      if (!ref) return false
      try {
        const r = await client.git.act(ref.hostId, ref.worktreeId, action)
        await load()
        return r
      } catch (e) {
        if (!disposed) opts.errors.current?.(e)
        await load()
        return false
      }
    },
  }
}

/**
 * 고른 워크트리의 git 상태. full이면 커밋 목록과 브랜치도 읽는다(Git 패널·Changes 화면).
 * 워크트리가 바뀌면 새로 읽고, 이전 워크트리의 늦은 답은 버린다.
 */
export function useGit(client: KrillClient, ref: WorktreeRef | undefined, opts: Opts = {}): GitView {
  const hostId = ref?.hostId
  const worktreeId = ref?.worktreeId
  const { full, poll, onError } = opts
  const err = useRef(onError)
  useEffect(() => {
    err.current = onError
  })
  const watcher = useMemo(
    () =>
      createGitWatcher(client, hostId && worktreeId ? { hostId, worktreeId } : undefined, {
        ...(full !== undefined ? { full } : {}),
        ...(poll !== undefined ? { poll } : {}),
        errors: err,
      }),
    [client, hostId, worktreeId, full, poll],
  )
  useEffect(() => {
    watcher.start()
    return () => watcher.dispose()
  }, [watcher])
  const snap = useSyncExternalStore(watcher.subscribe, watcher.get)
  return { ...snap, act: watcher.act, refresh: watcher.refresh }
}
