import { useCallback, useReducer } from 'react'

const all = new WeakMap<object, Map<string, unknown>>()

/**
 * 화면에서 사라져도 남는 상태. 서랍을 닫거나 기기를 돌리거나 폰에서 diff를 열면 패널이 사라지므로,
 * 쓰던 커밋 메시지와 펼친 폴더를 워크트리별로 기억한다. 앱(owner)을 닫으면 없어진다.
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

/** 삭제가 확정된 작업의 초안과 도구 상태만 비운다. */
export function forgetWorkspace(owner: object, ref: { hostId: string; worktreeId: string }) {
  const values = all.get(owner)
  if (!values) return
  const prefix = JSON.stringify([ref.hostId, ref.worktreeId]).slice(0, -1) + ','
  for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key)
}
