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
 * Which of the read items git ignores. Asks again whenever the list is reread.
 * Does not ask about the inside of ignored folders (there can be many, as in node_modules).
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
        // If unknown, everything is shown. The same failure is not reported on every list read.
        if (live && !failed.current) notify(e)
        failed.current = true
      }
      if (!live) return
      const ignored = new Set(found)
      latest.current = { ignored, checked: new Set(failed.current ? all : paths) }
      setKnown(latest.current)
      // The inside of a folder that is no longer ignored has not been queried yet.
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
