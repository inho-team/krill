import type { LogLine, LogSource } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'

/** The number of lines kept on screen. */
const KEEP = 2000
const EVERY_MS = 1000
/** When reading fails, as with a simulator that is off, asks again slowly. */
const RETRY_MS = 5000

type State = { lines: LogLine[]; loaded: boolean; error?: string }

/** Asks for new lines only while viewed. When the source changes, the caller recreates it with key. */
export function useLog(client: PitterClient, source: LogSource, on: boolean) {
  const [state, setState] = useState<State>({ lines: [], loaded: false })
  /** The last record and lines received. After a pause, continues from there. */
  const cursor = useRef({ log: '', after: 0 })
  const key = JSON.stringify(source)
  useEffect(() => {
    if (!on) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const next = (ms: number) => {
      if (live) timer = setTimeout(() => void read(), ms)
    }
    const read = async () => {
      if (document.hidden) return next(EVERY_MS)
      const { log, after } = cursor.current
      try {
        const chunk = await client.logs.read({
          source: JSON.parse(key) as LogSource,
          ...(log ? { log, after } : {}),
        })
        if (!live) return
        const same = log === chunk.log
        cursor.current = { log: chunk.log, after: chunk.lines.at(-1)?.seq ?? (same ? after : 0) }
        setState((s) =>
          s.loaded && !s.error && same && !chunk.lines.length
            ? s
            : { loaded: true, lines: same ? [...s.lines, ...chunk.lines].slice(-KEEP) : chunk.lines },
        )
        next(EVERY_MS)
      } catch (e) {
        if (!live) return
        setState((s) => ({ ...s, loaded: true, error: e instanceof Error ? e.message : String(e) }))
        next(RETRY_MS)
      }
    }
    void read()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [client, key, on])
  return { ...state, clear: () => setState((s) => ({ ...s, lines: [] })) }
}
