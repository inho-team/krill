import type { KnowledgeSource } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { BEFORE, firstWindow, markedBy, sectionsOf, snippet, trimPiece, wordIn } from '../src/knowledge/source-text.js'

const read = (all: string, start: number, end: number) => ({
  text: all.slice(start, end),
  start,
  end,
  total: all.length,
})

test('인용한 자리의 앞뒤를 함께 읽고, 긴 자리도 끝까지 읽는다', () => {
  expect(firstWindow(undefined).start).toBe(0)
  expect(firstWindow({ start: 100, end: 120 }).start).toBe(0)
  expect(firstWindow({ start: 50_000, end: 50_020 }).start).toBe(50_000 - BEFORE)
  expect(firstWindow({ start: 0, end: 90_000 }).end).toBeGreaterThan(90_000)
})

test('끊긴 문단은 버리고 인용한 자리와 원문에서의 위치는 지킨다', () => {
  const all = '첫 문단이다.\n\n둘째 문단이다.\n\n셋째 문단이다.\n\n넷째 문단이다.'
  const at = all.indexOf('셋째')
  const piece = trimPiece(read(all, 3, all.length - 3), { start: at, end: at + 2 }, { head: true, tail: true })
  expect(piece.text).toBe('둘째 문단이다.\n\n셋째 문단이다.\n\n')
  expect(all.slice(piece.start, piece.start + piece.text.length)).toBe(piece.text)
  // 나눌 곳이 없으면 읽은 것을 모두 보인다.
  const long = 'ㄱ'.repeat(50)
  expect(trimPiece(read(long, 10, 40), { start: 20, end: 25 }, { head: true, tail: true })).toEqual({
    start: 10,
    text: 'ㄱ'.repeat(30),
  })
})

test('쪽 표시로 나누고, 이어 읽은 토막에는 앞 쪽의 번호를 잇는다', () => {
  const all = '<!-- 쪽 1 -->\n하나\n\n<!-- 쪽 2 -->\n둘의 앞\n\n둘의 뒤'
  const mid = all.indexOf('둘의 뒤')
  const pieces = [
    { start: 0, text: all.slice(0, mid) },
    { start: mid, text: all.slice(mid) },
  ]
  const sections = sectionsOf(pieces, true)
  expect(sections.map((s) => [s.n, s.text.trim()])).toEqual([
    [1, '하나'],
    [2, '둘의 앞'],
    [2, '둘의 뒤'],
  ])
  for (const s of sections) expect(all.slice(s.start, s.start + s.text.length)).toBe(s.text)
  // 표시가 없는 자료에 적힌 같은 글은 나누지 않는다.
  expect(sectionsOf(pieces, false)).toEqual(pieces)
})

test('웹에서 받은 PDF에도 쪽이 있다', () => {
  const s = { kind: 'web', original: 'original.pdf' } as KnowledgeSource
  expect(markedBy(s)).toBe('page')
  expect(markedBy({ ...s, original: 'original.html' })).toBeUndefined()
  expect(markedBy({ ...s, kind: 'csv', original: 'original.csv' })).toBe('row')
})

test('찾은 말을 대소문자와 관계없이 찾고, 표시에 적힌 글자는 찾은 것으로 보지 않는다', () => {
  expect(wordIn('Use the API key', 'api')).toEqual({ start: 8, end: 11 })
  expect(wordIn('환불은 이틀 걸린다', '절차 환불')).toEqual({ start: 0, end: 2 })
  const row = '<!-- 행 3 -->\n고행 길'
  expect(wordIn(row, '행').start).toBe(row.indexOf('고행') + 1)
  expect(snippet(row, wordIn(row, '행'))).toEqual({ before: ' 고', word: '행', after: ' 길' })
})
