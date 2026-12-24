import type { LogLine, LogSource } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'

/** 화면에 두는 줄 수. */
const KEEP = 2000
const EVERY_MS = 1000
/** 꺼진 시뮬레이터처럼 읽지 못하면 천천히 다시 묻는다. */
const RETRY_MS = 5000

type State = { lines: LogLine[]; loaded: boolean; error?: string }

/** 보는 동안만 새 줄을 묻는다. 출처가 바뀌면 부르는 쪽이 key로 새로 만든다. */
export function useLog(client: PitterClient, source: LogSource, on: boolean) {
  const [state, setState] = useState<State>({ lines: [], loaded: false })
  /** 마지막으로 받은 기록과 줄. 멈췄다 이어도 그 뒤부터 묻는다. */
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
