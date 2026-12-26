import { commandRows } from '../src/terminal/terminal-history.js'
import { translator } from '../src/i18n/index.js'
import { test, expect } from 'vitest'
import { recallPrompt } from '../src/agent/prompt-recall.js'
import type { AgentItem } from '@pitter/protocol'
const row = (id: string, text: string): AgentItem => ({ id, text, revision: 1, kind: 'user' })
test('the same text sent in a row is recalled once, by the last ID', () => {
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
test('finds the next text even after new messages and temporary ID replacement', () => {
  const items = [row('1', 'a'), row('2', 'b'), row('3', 'a'), row('4', 'c')]
  expect(recallPrompt(items, '1', 'a', false)?.text).toBe('b')
  expect(recallPrompt(items, 'echo', 'a', false)?.text).toBe('c')
  expect(recallPrompt(items, 'echo', 'missing', false)).toBeUndefined()
  expect(recallPrompt(items, '4', 'c', false)?.text).toBe('')
})

test('merges terminal commands in time order and recalls one that also remains in the conversation only once', () => {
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
