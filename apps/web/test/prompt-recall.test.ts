import { commandRows } from '../src/terminal/terminal-history.js'
import { translator } from '../src/i18n/index.js'
import { test, expect } from 'vitest'
import { recallPrompt } from '../src/agent/prompt-recall.js'
import type { AgentItem } from '@pitter/protocol'
const row = (id: string, text: string): AgentItem => ({ id, text, revision: 1, kind: 'user' })
test('연속해서 보낸 같은 글은 마지막 ID로 한 번만 불러온다', () => {
  const items: AgentItem[] = [
    row('1', 'a'),
    row('2', 'b'),
    { ...row('3', 'x'), kind: 'assistant' },
    row('4', ' b '),
    { ...row('5', 'x'), excludeFromRecall: true },
    row('6', ' '),
  ]
  expect(recallPrompt(items, undefined, '', true)).toEqual({ id: '4', text: 'b' })
  expect(recallPrompt(items, '4', 'b', true)?.text).toBe('a')
  expect(recallPrompt(items, '1', 'a', true)).toBeUndefined()
  expect(recallPrompt(items, undefined, ' ', true)).toBeUndefined()
  expect(recallPrompt(items, undefined, '', false)).toBeUndefined()
})
test('새 메시지와 임시 ID 교체 뒤에도 다음 글을 찾는다', () => {
  const items = [row('1', 'a'), row('2', 'b'), row('3', 'a'), row('4', 'c')]
  expect(recallPrompt(items, '1', 'a', false)?.text).toBe('b')
  expect(recallPrompt(items, 'echo', 'a', false)?.text).toBe('c')
  expect(recallPrompt(items, 'echo', 'missing', false)).toBeUndefined()
  expect(recallPrompt(items, '4', 'c', false)?.text).toBe('')
})

test('터미널 명령을 시각 순서로 합치고 대화에 남은 같은 명령은 한 번만 불러온다', () => {
  const items = [
    { ...row('1', 'a'), observedAt: 1 },
    { ...row('2', '/status'), observedAt: 3 },
    { ...row('3', 'b'), observedAt: 5 },
  ]
  const commands = [
    { id: 'c', text: '/status', sentAt: 2, after: '1' },
    { id: 'd', text: '/help', sentAt: 4, after: '2' },
  ]
  const projected = commandRows(items, commands, translator('en'))
  expect(projected.items.map((item) => item.text)).toEqual(['a', 'Ran /status', 'Ran /help', 'b'])
  expect(recallPrompt(projected.recall, '3', 'b', true)?.text).toBe('/help')
  expect(recallPrompt(projected.recall, 'd', '/help', true)?.id).toBe('2')
  expect(recallPrompt(projected.recall, '2', '/status', true)?.text).toBe('a')
})
