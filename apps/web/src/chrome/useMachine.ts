import { useCallback, useEffect, useRef, useState } from 'react'

export type Reading<T> = { value?: T; error?: string }

/**
 * Reads the same thing from every connected device. Skips when the window is hidden or a device's previous read has not finished.
 * If reading fails, keeps the reason instead of the last value. Does not read when everyMs is 0.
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
