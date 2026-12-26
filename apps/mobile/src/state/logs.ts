import {
  LOG_LEVELS,
  type LogChunk,
  type LogLevel,
  type LogLine,
  type LogRequest,
  type LogSource,
} from '@pitter/protocol'

/** How many lines are kept on screen. */
export const KEEP = 2000

/** The lines received, and where to ask from next. */
export type LogTail = { log: string; after: number; lines: LogLine[] }
export const EMPTY_TAIL: LogTail = { log: '', after: 0, lines: [] }

export const nextRequest = (source: LogSource, tail: LogTail): LogRequest =>
  tail.log ? { source, log: tail.log, after: tail.after } : { source }

/** Appends if it is the same log; if the log changed (the server restarted), replaces it with the lines received. */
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

/** Lines at or above the chosen level that contain the search text. Case is ignored. */
export function shownLines(lines: LogLine[], min: LogLevel, query: string): LogLine[] {
  const floor = LOG_LEVELS.indexOf(min)
  const q = query.trim().toLowerCase()
  return lines.filter(
    (l) =>
      LOG_LEVELS.indexOf(l.level) >= floor &&
      (!q || l.text.toLowerCase().includes(q) || (l.from ?? '').toLowerCase().includes(q)),
  )
}
