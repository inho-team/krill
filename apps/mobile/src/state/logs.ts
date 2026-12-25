import {
  LOG_LEVELS,
  type LogChunk,
  type LogLevel,
  type LogLine,
  type LogRequest,
  type LogSource,
} from '@pitter/protocol'

/** 화면에 두는 줄 수. */
export const KEEP = 2000

/** 받은 줄과, 다음에 어디부터 물을지. */
export type LogTail = { log: string; after: number; lines: LogLine[] }
export const EMPTY_TAIL: LogTail = { log: '', after: 0, lines: [] }

export const nextRequest = (source: LogSource, tail: LogTail): LogRequest =>
  tail.log ? { source, log: tail.log, after: tail.after } : { source }

/** 같은 기록이면 뒤에 잇고, 기록이 바뀌었으면(서버를 다시 켰다) 받은 줄로 바꾼다. */
export function addChunk(tail: LogTail, chunk: LogChunk): LogTail {
  const same = tail.log === chunk.log
  const last = chunk.lines.at(-1)?.seq
  if (same && last === undefined) return tail
  return {
    log: chunk.log,
    after: last ?? 0,
    lines: (same ? [...tail.lines, ...chunk.lines] : chunk.lines).slice(-KEEP),
  }
}

/** 고른 수준 이상이고 찾는 말이 든 줄. 대소문자는 가리지 않는다. */
export function shownLines(lines: LogLine[], min: LogLevel, query: string): LogLine[] {
  const floor = LOG_LEVELS.indexOf(min)
  const q = query.trim().toLowerCase()
  return lines.filter(
    (l) =>
      LOG_LEVELS.indexOf(l.level) >= floor &&
      (!q || l.text.toLowerCase().includes(q) || (l.from ?? '').toLowerCase().includes(q)),
  )
}
