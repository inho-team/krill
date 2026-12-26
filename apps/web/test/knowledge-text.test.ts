import type { KnowledgeSource } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { BEFORE, firstWindow, markedBy, sectionsOf, snippet, trimPiece, wordIn } from '../src/knowledge/source-text.js'

const read = (all: string, start: number, end: number) => ({
  text: all.slice(start, end),
  start,
  end,
  total: all.length,
})

test('reads around the quoted place, and reads even a long place to its end', () => {
  expect(firstWindow(undefined).start).toBe(0)
  expect(firstWindow({ start: 100, end: 120 }).start).toBe(0)
  expect(firstWindow({ start: 50_000, end: 50_020 }).start).toBe(50_000 - BEFORE)
  expect(firstWindow({ start: 0, end: 90_000 }).end).toBeGreaterThan(90_000)
})

test('drops cut-off paragraphs and keeps the quoted place and its position in the source', () => {
  const all = 'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n\nFourth paragraph.'
  const at = all.indexOf('Third')
  const piece = trimPiece(read(all, 3, all.length - 3), { start: at, end: at + 2 }, { head: true, tail: true })
  expect(piece.text).toBe('Second paragraph.\n\nThird paragraph.\n\n')
  expect(all.slice(piece.start, piece.start + piece.text.length)).toBe(piece.text)
  // If there is nowhere to split, shows everything that was read.
  const long = 'ㄱ'.repeat(50)
  expect(trimPiece(read(long, 10, 40), { start: 20, end: 25 }, { head: true, tail: true })).toEqual({
    start: 10,
    text: 'ㄱ'.repeat(30),
  })
})

test('splits at page marks, and a piece read later continues the earlier page number', () => {
  const all = '<!-- 쪽 1 -->\none\n\n<!-- 쪽 2 -->\nstart of two\n\nend of two'
  const mid = all.indexOf('end of two')
  const pieces = [
    { start: 0, text: all.slice(0, mid) },
    { start: mid, text: all.slice(mid) },
  ]
  const sections = sectionsOf(pieces, true)
  expect(sections.map((s) => [s.n, s.text.trim()])).toEqual([
    [1, 'one'],
    [2, 'start of two'],
    [2, 'end of two'],
  ])
  for (const s of sections) expect(all.slice(s.start, s.start + s.text.length)).toBe(s.text)
  // The same text written in a source without marks is not split.
  expect(sectionsOf(pieces, false)).toEqual(pieces)
})

test('a PDF fetched from the web has pages too', () => {
  const s = { kind: 'web', original: 'original.pdf' } as KnowledgeSource
  expect(markedBy(s)).toBe('page')
  expect(markedBy({ ...s, original: 'original.html' })).toBeUndefined()
  expect(markedBy({ ...s, kind: 'csv', original: 'original.csv' })).toBe('row')
})

test('finds words regardless of case, and does not count characters inside marks as matches', () => {
  expect(wordIn('Use the API key', 'api')).toEqual({ start: 8, end: 11 })
  expect(wordIn('환불은 이틀 걸린다', '절차 환불')).toEqual({ start: 0, end: 2 })
  const row = '<!-- 행 3 -->\n고행 길'
  expect(wordIn(row, '행').start).toBe(row.indexOf('고행') + 1)
  expect(snippet(row, wordIn(row, '행'))).toEqual({ before: ' 고', word: '행', after: ' 길' })
})
