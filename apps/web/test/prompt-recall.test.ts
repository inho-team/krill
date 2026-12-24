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
    { ...row('c', '/status'), observedAt: 2 },
    { ...row('d', '/help'), observedAt: 4 },
  ]
  expect(recallPrompt(items, '3', 'b', true, commands)?.text).toBe('/help')
  expect(recallPrompt(items, 'd', '/help', true, commands)?.id).toBe('2')
  expect(recallPrompt(items, '2', '/status', true, commands)?.text).toBe('a')
})
