import type { LogLine } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { addChunk, EMPTY_TAIL, KEEP, nextRequest, shownLines } from '../src/state/logs'

const line = (seq: number, text = `줄 ${seq}`, level: LogLine['level'] = 'info', from?: string): LogLine => ({
  seq,
  at: '',
  level,
  text,
  ...(from ? { from } : {}),
})

test('받은 줄 뒤부터 묻고, 기록이 바뀌면 받은 줄로 바꾼다', () => {
  const source = { kind: 'app' } as const
  expect(nextRequest(source, EMPTY_TAIL)).toEqual({ source })
  const one = addChunk(EMPTY_TAIL, { log: 'a', lines: [line(1), line(2)] })
  expect(nextRequest(source, one)).toEqual({ source, log: 'a', after: 2 })

  // 새 줄이 없으면 같은 것을 돌려줘 화면을 다시 그리지 않는다.
  expect(addChunk(one, { log: 'a', lines: [] })).toBe(one)
  const two = addChunk(one, { log: 'a', lines: [line(3)] })
  expect(two.lines.map((l) => l.seq)).toEqual([1, 2, 3])

  const again = addChunk(two, { log: 'b', lines: [line(1, '새 기록')] })
  expect(again).toEqual({ log: 'b', after: 1, lines: [line(1, '새 기록')] })
  expect(addChunk(two, { log: 'b', lines: [] })).toEqual({ log: 'b', after: 0, lines: [] })
})

test('줄이 넘치면 오래된 것부터 버린다', () => {
  const many = Array.from({ length: KEEP + 5 }, (_, i) => line(i + 1))
  const tail = addChunk(EMPTY_TAIL, { log: 'a', lines: many })
  expect([tail.lines.length, tail.lines[0]!.seq, tail.after]).toEqual([KEEP, 6, KEEP + 5])
})

test('고른 수준 이상과 찾는 말이 든 줄만 보인다', () => {
  const lines = [
    line(1, 'debug 줄', 'debug'),
    line(2, 'Connected', 'info', 'Net'),
    line(3, '느리다', 'warn'),
    line(4, '실패', 'error'),
  ]
  expect(shownLines(lines, 'debug', '').length).toBe(4)
  expect(shownLines(lines, 'warn', '').map((l) => l.seq)).toEqual([3, 4])
  expect(shownLines(lines, 'debug', ' connected ').map((l) => l.seq)).toEqual([2])
  expect(shownLines(lines, 'debug', 'net').map((l) => l.seq)).toEqual([2])
})
