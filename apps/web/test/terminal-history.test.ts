import { expect, test } from 'vitest'
import type { TerminalConversation } from '@pitter/protocol'
import { translator } from '../src/i18n/index.js'
import { commandRows, mergeTerminalPage } from '../src/terminal/terminal-history.js'
const page = (beforeOffset: number | undefined, ...ids: string[]): TerminalConversation => ({
  source: 'a',
  sessionId: 's',
  agent: 'claude',
  incarnation: 'i',
  status: 'idle',
  beforeOffset,
  items: ids.map((id) => ({ kind: 'assistant', id, revision: 0, text: id })),
})
test('shows a row once with its latest content when an older page and the latest response overlap', () => {
  const prev = mergeTerminalPage(page(90, 'b', 'c'), page(50, 'a', 'b'), true)
  const fresh = page(100, 'c', 'd')
  fresh.items![0]!.text = 'edited'
  const result = mergeTerminalPage(prev, fresh, false)
  expect(result.items?.map((i) => i.text)).toEqual(['a', 'b', 'edited', 'd'])
  expect(result.beforeOffset).toBe(50)
})
test('does not mix in old history when the run or source changes or the two pages do not connect', () => {
  const prev = page(40, 'a', 'b')
  for (const next of [
    page(200, 'c', 'd'),
    { ...page(50, 'b', 'c'), source: 'other' },
    { ...page(50, 'b', 'c'), incarnation: 'new' },
    page(undefined, 'b', 'c'),
  ]) {
    expect(mergeTerminalPage(prev, next, false)).toBe(next)
  }
})

test('separates a cleared conversation from new replies by time even without the row before the command', () => {
  const commands = [
    { id: '1', text: '/status', sentAt: 1, after: 'start' },
    { id: '2', text: '/clear', sentAt: 3, after: 'gone' },
  ]
  const items = page(0, 'a', 'b', 'new').items!.map((row, i) => ({ ...row, observedAt: 2 + i }))
  const result = commandRows(items, commands, translator('en'))
  expect(result.items.map((i) => i.text)).toEqual(['Ran /status', 'Ran /clear', 'new'])
  expect(result.recall.map((i) => i.text)).toEqual(['/status', '/clear', 'new'])
  expect(result.atClearBoundary).toBe(true)
  expect(commandRows(items.slice(-1), commands, translator('en')).atClearBoundary).toBe(false)
  expect(items).toHaveLength(3)
})
test('keeps new replies when a conversation without times is replaced as a whole', () => {
  const commands = [{ id: '1', text: '/clear', sentAt: 1, after: 'old' }]
  const project = (...ids: string[]) =>
    commandRows(page(0, ...ids).items!, commands, translator('ko')).items.map((i) => i.text)
  expect(project('old')).toEqual(['/clear 명령을 실행했습니다.'])
  expect(project('new')).toEqual(['/clear 명령을 실행했습니다.', 'new'])
  expect(project('old', 'new')).toEqual(project('new'))
})
