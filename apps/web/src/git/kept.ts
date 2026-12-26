import { useCallback, useReducer } from 'react'

const all = new WeakMap<object, Map<string, unknown>>()

/**
 * State that survives leaving the screen. The panel disappears when the drawer closes, the device rotates or a diff opens on a phone,
 * so the commit message being written and the expanded folders are remembered per worktree. Gone when the app (owner) closes.
 */
export function useKept<T>(
  owner: object,
  worktree: { hostId: string; worktreeId: string } | undefined,
  name: string,
  initial: T,
): [T, (value: T) => void] {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const key = JSON.stringify([worktree?.hostId, worktree?.worktreeId, name])
  const values = all.get(owner)
  const set = useCallback(
    (value: T) => {
      if (!all.has(owner)) all.set(owner, new Map())
      all.get(owner)!.set(key, value)
      redraw()
    },
    [owner, key],
  )
  return [values?.has(key) ? (values.get(key) as T) : initial, set]
}

/** Clears only the drafts and tool state of work whose deletion is confirmed. */
export function forgetWorkspace(owner: object, ref: { hostId: string; worktreeId: string }) {
  const values = all.get(owner)
  if (!values) return
  const prefix = JSON.stringify([ref.hostId, ref.worktreeId]).slice(0, -1) + ','
  for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key)
}
