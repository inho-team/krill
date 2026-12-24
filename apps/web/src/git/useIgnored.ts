import type { FileEntry } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'

type Known = { ignored: ReadonlySet<string>; checked: ReadonlySet<string> }
const NOTHING: Known = { ignored: new Set(), checked: new Set() }
const underIgnored = (path: string, ignored: ReadonlySet<string>) => {
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1))
    if (ignored.has(path.slice(0, at))) return true
  return false
}

/**
 * 읽은 항목 가운데 git이 무시하는 것. 목록을 다시 읽을 때마다 다시 묻는다.
 * 무시하는 폴더 안은 묻지 않는다(node_modules처럼 많을 수 있다).
 */
export function useIgnored(
  client: PitterClient,
  worktree: WorktreeRef,
  dirs: Record<string, FileEntry[]>,
  enabled: boolean,
  notify: (e: unknown) => void,
) {
  const [known, setKnown] = useState(NOTHING)
  const latest = useRef(known)
  const failed = useRef(false)
  const { hostId, worktreeId } = worktree
  useEffect(() => {
    if (!enabled) return
    const all = Object.entries(dirs).flatMap(([dir, list]) => list.map((e) => (dir ? `${dir}/${e.name}` : e.name)))
    if (!all.length) return
    let live = true
    const ask = async () => {
      const before = latest.current.ignored
      const paths = all.filter((path) => !underIgnored(path, before))
      let found: string[] = []
      try {
        found = await client.git.ignored(hostId, worktreeId, paths)
        failed.current = false
      } catch (e) {
        // 모르면 모두 보인다. 같은 실패를 목록을 읽을 때마다 되풀이해 알리지 않는다.
        if (live && !failed.current) notify(e)
        failed.current = true
      }
      if (!live) return
      const ignored = new Set(found)
      latest.current = { ignored, checked: new Set(failed.current ? all : paths) }
      setKnown(latest.current)
      // 무시가 풀린 폴더 안은 아직 묻지 않았다.
      if (!failed.current && paths.some((path) => before.has(path) && !ignored.has(path))) await ask()
    }
    void ask()
    return () => {
      live = false
    }
  }, [client, hostId, worktreeId, dirs, enabled, notify])
  const unknown = useCallback((path: string) => enabled && !known.checked.has(path), [enabled, known])
  return { ignored: enabled ? known.ignored : NOTHING.ignored, unknown }
}
