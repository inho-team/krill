import type { LogLine } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { addChunk, EMPTY_TAIL, KEEP, nextRequest, shownLines } from '../src/state/logs'

const line = (seq: number, text = `line ${seq}`, level: LogLine['level'] = 'info', from?: string): LogLine => ({
  seq,
  at: '',
  level,
  text,
  ...(from ? { from } : {}),
})

test('asks from after the received lines, and replaces them when the log changes', () => {
  const source = { kind: 'app' } as const
  expect(nextRequest(source, EMPTY_TAIL)).toEqual({ source })
  const one = addChunk(EMPTY_TAIL, { log: 'a', lines: [line(1), line(2)] })
  expect(nextRequest(source, one)).toEqual({ source, log: 'a', after: 2 })

  // With no new lines, return the same object so the screen is not redrawn.
  expect(addChunk(one, { log: 'a', lines: [] })).toBe(one)
  const two = addChunk(one, { log: 'a', lines: [line(3)] })
  expect(two.lines.map((l) => l.seq)).toEqual([1, 2, 3])

  const again = addChunk(two, { log: 'b', lines: [line(1, 'new log')] })
  expect(again).toEqual({ log: 'b', after: 1, lines: [line(1, 'new log')] })
  expect(addChunk(two, { log: 'b', lines: [] })).toEqual({ log: 'b', after: 0, lines: [] })
})

test('drops the oldest lines when there are too many', () => {
  const many = Array.from({ length: KEEP + 5 }, (_, i) => line(i + 1))
  const tail = addChunk(EMPTY_TAIL, { log: 'a', lines: many })
  expect([tail.lines.length, tail.lines[0]!.seq, tail.after]).toEqual([KEEP, 6, KEEP + 5])
})

test('shows only lines at or above the chosen level that contain the search text', () => {
  const lines = [
    line(1, 'debug line', 'debug'),
    line(2, 'Connected', 'info', 'Net'),
    line(3, 'slow', 'warn'),
    line(4, 'failed', 'error'),
  ]
  expect(shownLines(lines, 'debug', '').length).toBe(4)
  expect(shownLines(lines, 'warn', '').map((l) => l.seq)).toEqual([3, 4])
  expect(shownLines(lines, 'debug', ' connected ').map((l) => l.seq)).toEqual([2])
  expect(shownLines(lines, 'debug', 'net').map((l) => l.seq)).toEqual([2])
})
