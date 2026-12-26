import type { ServerMessage } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useConnection } from '../connection/provider'

/**
 * Keeps a read value current. The computer's notice (changed) has no content, so it reads again on every change, and notices that
 * arrive while reading are combined into one more read. The last value read stays while disconnected. When key changes, it reads anew.
 */
export function useReading<A, T>(
  key: string,
  api: A | undefined,
  load: (api: A) => Promise<T>,
  changed: ServerMessage['type'],
  /** The wording for why it could not be read. */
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
