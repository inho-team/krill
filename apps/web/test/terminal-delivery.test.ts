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

test('전송 전의 같은 글과 자동 입력을 건너뛰고 답변 전의 빈 기록에서만 말풍선을 복원한다', () => {
  const d = new TerminalDelivery()
  const old = row('old', '같은 글')
  const id = d.add(target, old, '같은\n글', [], 1)
  const latest = row('new', '같은 글')
  expect(read(d, old, { ...latest, excludeFromRecall: true })).toEqual([id])
  expect(read(d, old, latest)).toEqual([])
  expect(read(d)).toEqual([id])
  expect(read(d, old, latest, reply)).toEqual([])
  expect(read(d)).toEqual([])
})
test('같은 글의 앞선 답변을 정리해도 두 번째 전송이 첫 행과 합쳐지지 않는다', () => {
  const d = new TerminalDelivery()
  d.add(target, undefined, 'hi', [], 1)
  const second = d.add(target, undefined, 'hi', [], 2)
  const first = row('first', 'hi')
  expect(read(d, first, reply)).toEqual([second])
  expect(read(d, first, reply)).toEqual([second])
  expect(read(d, first, reply, row('second', 'hi'))).toEqual([])
})
test('터미널이 연속 입력을 한 줄로 붙이면 양쪽 임시 행을 모두 숨긴다', () => {
  const d = new TerminalDelivery()
  d.add(target, undefined, 'hello', [], 1)
  d.add(target, undefined, 'world', [], 2)
  expect(read(d, row('both', 'helloworld'), reply)).toEqual([])
  expect(read(d)).toEqual([])
})
test('최근 8개만 유지하고 다른 세션과 실행에 노출하지 않는다', () => {
  const d = new TerminalDelivery()
  for (let i = 0; i < 10; i++) d.add(target, undefined, String(i), [], i)
  expect(d.read(target)?.map((e) => e.row.text)).toEqual(['2', '3', '4', '5', '6', '7', '8', '9'])
  expect(d.read({ ...target, agent: 'claude' })).toBeUndefined()
  expect(d.read({ ...target, incarnation: 'new' })).toBeUndefined()
  expect(d.read({ ...target, sessionId: 'other' })).toBeUndefined()
  d.clear(target)
  expect(read(d)).toEqual([])
})
test('첨부만 있는 글은 파일 개수로 대조하고 전송을 취소하면 말풍선을 없앤다', () => {
  const d = new TerminalDelivery()
  const id = d.add(target, undefined, '', [new File(['a'], 'a.png')], 10)
  expect(read(d, row('x', ''))).toEqual([id])
  expect(read(d, { ...row('x', ''), files: ['uploaded.png'] })).toEqual([])
  d.cancel(id)
  expect(read(d)).toEqual([])
})

test('확인 응답보다 기록이 먼저 도착해도 새로 보낸 글이 맞으면 기억한다', () => {
  const d = new TerminalDelivery()
  const old = row('old', '같은 글')
  const id = d.add(target, old, '같은 글', [], 1)
  read(d, old)
  expect(d.sawSubmission(id)).toBe(false)
  read(d, old, row('new', '같은 글'), reply)
  expect(d.sawSubmission(id)).toBe(true)
  expect(d.read(target)).toHaveLength(0)
})
test('임시 행이 사라져도 공백이 달라졌거나 전송 전 행이 없으면 전송을 확정하지 않는다', () => {
  const d = new TerminalDelivery()
  const old = row('old', '이전')
  const id = d.add(target, old, '메모 1', [], 1)
  expect(read(d, row('a', '메모 1'))).toEqual([])
  expect(d.sawSubmission(id)).toBe(false)
  expect(read(d, old, row('b', '메모\n1'))).toEqual([])
  expect(d.sawSubmission(id)).toBe(false)
})
test('첨부 개수만 일치할 때 초안을 지우지 않는다', () => {
  const d = new TerminalDelivery()
  const id = d.add(target, undefined, '', [new File(['a'], 'note.txt')], 1)
  expect(read(d, { ...row('x', ''), files: ['other.txt'] })).toEqual([])
  expect(d.sawSubmission(id)).toBe(false)
})
