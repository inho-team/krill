import { expect, test } from 'vitest'
import type { AgentItem } from '@pitter/protocol'
import { TerminalDelivery, deliveryRows } from '../src/terminal/terminal-delivery.js'
const target = { agent: 'codex', sessionId: 's', incarnation: 'i' }
const row = (id: string, text: string): AgentItem => ({ kind: 'user', id, text, revision: 0 })
const reply: AgentItem = { ...row('r', '답'), kind: 'assistant' }
function read(d: TerminalDelivery, ...rows: AgentItem[]) {
  const entries = d.read(target)
  const { visible, keep, confirmed } = deliveryRows(entries, rows)
  d.settle(entries, keep, confirmed)
  return visible.map((r) => r.id)
}

test('skips identical text and automatic input from before the send, and restores the bubble only for an empty history before the reply', () => {
  const d = new TerminalDelivery()
  const old = row('old', 'same text')
  const id = d.add(target, old, 'same\ntext', [], 1)
  const latest = row('new', 'same text')
  expect(read(d, old, { ...latest, excludeFromRecall: true })).toEqual([id])
  expect(read(d, old, latest)).toEqual([])
  expect(read(d)).toEqual([id])
  expect(read(d, old, latest, reply)).toEqual([])
  expect(read(d)).toEqual([])
})
test('settling the earlier reply to identical text does not merge the second send with the first row', () => {
  const d = new TerminalDelivery()
  d.add(target, undefined, 'hi', [], 1)
  const second = d.add(target, undefined, 'hi', [], 2)
  const first = row('first', 'hi')
  expect(read(d, first, reply)).toEqual([second])
  expect(read(d, first, reply)).toEqual([second])
  expect(read(d, first, reply, row('second', 'hi'))).toEqual([])
})
test('hides both temporary rows when the terminal joins consecutive input into one line', () => {
  const d = new TerminalDelivery()
  d.add(target, undefined, 'hello', [], 1)
  d.add(target, undefined, 'world', [], 2)
  expect(read(d, row('both', 'helloworld'), reply)).toEqual([])
  expect(read(d)).toEqual([])
})
test('keeps only the latest 8 and does not expose them to other sessions or runs', () => {
  const d = new TerminalDelivery()
  for (let i = 0; i < 10; i++) d.add(target, undefined, String(i), [], i)
  expect(d.read(target)?.map((e) => e.row.text)).toEqual(['2', '3', '4', '5', '6', '7', '8', '9'])
  expect(d.read({ ...target, agent: 'claude' })).toBeUndefined()
  expect(d.read({ ...target, incarnation: 'new' })).toBeUndefined()
  expect(d.read({ ...target, sessionId: 'other' })).toBeUndefined()
  d.clear(target)
  expect(read(d)).toEqual([])
})
test('matches attachment-only text by file count and removes the bubble when the send is cancelled', () => {
  const d = new TerminalDelivery()
  const id = d.add(target, undefined, '', [new File(['a'], 'a.png')], 10)
  expect(read(d, row('x', ''))).toEqual([id])
  expect(read(d, { ...row('x', ''), files: ['uploaded.png'] })).toEqual([])
  d.cancel(id)
  expect(read(d)).toEqual([])
})

test('remembers newly sent text that matches even when the history arrives before the acknowledgement', () => {
  const d = new TerminalDelivery()
  const old = row('old', 'same text')
  const id = d.add(target, old, 'same text', [], 1)
  read(d, old)
  expect(d.sawSubmission(id)).toBe(false)
  read(d, old, row('new', 'same text'), reply)
  expect(d.sawSubmission(id)).toBe(true)
  expect(d.read(target)).toHaveLength(0)
})
test('does not confirm a send when whitespace differs or the row before the send is missing, even if the temporary row is gone', () => {
  const d = new TerminalDelivery()
  const old = row('old', '이전')
  const id = d.add(target, old, 'note 1', [], 1)
  expect(read(d, row('a', 'note 1'))).toEqual([])
  expect(d.sawSubmission(id)).toBe(false)
  expect(read(d, old, row('b', 'note\n1'))).toEqual([])
  expect(d.sawSubmission(id)).toBe(false)
})
test('does not clear the draft when only the attachment count matches', () => {
  const d = new TerminalDelivery()
  const id = d.add(target, undefined, '', [new File(['a'], 'note.txt')], 1)
  expect(read(d, { ...row('x', ''), files: ['other.txt'] })).toEqual([])
  expect(d.sawSubmission(id)).toBe(false)
})
