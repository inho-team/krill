import type { ServerMessage } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useConnection } from '../connection/provider'

/**
 * 읽은 값을 지금 상태로 유지한다. 컴퓨터의 알림(changed)에는 내용이 없어 바뀔 때마다 다시 읽고, 읽는 동안 온
 * 알림은 모아서 한 번만 더 읽는다. 끊긴 동안에도 마지막으로 읽은 것은 남긴다. key가 바뀌면 새로 읽는다.
 */
export function useReading<A, T>(
  key: string,
  api: A | undefined,
  load: (api: A) => Promise<T>,
  changed: ServerMessage['type'],
  /** 읽지 못한 까닭의 문구. */
  say: (e: unknown) => string,
) {
  const { live, phase } = useConnection()
  const connected = phase.kind === 'connected'
  const [state, set] = useState<{ key: string; data?: T; problem?: string }>()
  const latest = useRef(load)
  const why = useRef(say)
  const reload = useRef(() => {})
  useEffect(() => {
    latest.current = load
    why.current = say
  })
  useEffect(() => {
    if (!api || !connected) return
    let on = true
    let busy = false
    let again = false
    const go = async () => {
      again = true
      if (busy) return
      busy = true
      while (on && again) {
        again = false
        try {
          const data = await latest.current(api)
          if (on) set({ key, data })
        } catch (e) {
          const problem = why.current(e)
          if (on) set((s) => (s?.key === key ? { ...s, problem } : { key, problem }))
        }
      }
      busy = false
    }
    reload.current = () => void go()
    void go()
    const off = live.join({
      receive: (m) => {
        if (m.type === changed) void go()
      },
      closed: () => undefined,
    })
    return () => {
      on = false
      off()
    }
  }, [api, connected, live, key, changed])
  const now = state?.key === key ? state : undefined
  return { data: now?.data, problem: now?.problem, reload: useCallback(() => reload.current(), []) }
}
