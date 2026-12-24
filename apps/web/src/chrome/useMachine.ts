import { useCallback, useEffect, useRef, useState } from 'react'

export type Reading<T> = { value?: T; error?: string }

/**
 * 연결된 기기마다 같은 것을 읽는다. 창이 가려졌거나 앞선 읽기가 끝나지 않은 기기는 건너뛴다.
 * 읽지 못하면 마지막 값 대신 까닭을 둔다. everyMs가 0이면 읽지 않는다.
 */
export function useMachine<T>(hostIds: string[], load: (hostId: string) => Promise<T>, everyMs: number) {
  const [readings, setReadings] = useState<Record<string, Reading<T>>>({})
  const busy = useRef(new Set<string>())
  const latest = useRef(load)
  useEffect(() => {
    latest.current = load
  })
  const read = useCallback(async (hostId: string) => {
    if (busy.current.has(hostId)) return
    busy.current.add(hostId)
    let next: Reading<T>
    try {
      next = { value: await latest.current(hostId) }
    } catch (e) {
      next = { error: e instanceof Error ? e.message : String(e) }
    } finally {
      busy.current.delete(hostId)
    }
    setReadings((all) => ({ ...all, [hostId]: next }))
  }, [])
  const key = hostIds.join('\n')
  useEffect(() => {
    if (!everyMs || !key) return
    const all = () => {
      if (!document.hidden) for (const id of key.split('\n')) void read(id)
    }
    all()
    const timer = setInterval(all, everyMs)
    return () => clearInterval(timer)
  }, [key, everyMs, read])
  return { readings, read }
}
