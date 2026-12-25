import { EventEmitter } from 'node:events'
import type { Debugger } from 'electron'
import { expect, test } from 'vitest'
import { cdpOf } from '../src/browser-cdp.js'

function rig() {
  const answer = new Map<string, (v: unknown) => void>()
  const dbg = Object.assign(new EventEmitter(), {
    sendCommand: (method: string) => new Promise((ok) => answer.set(method, ok)),
  }) as unknown as Debugger & EventEmitter
  const cdp = cdpOf(dbg)
  const target = (what: 'attachedToTarget' | 'detachedFromTarget', sessionId: string, parent = '') =>
    dbg.emit('message', {}, `Target.${what}`, { sessionId }, parent)
  return { cdp, dbg, answer, target }
}

test('iframe이 사라지면 그 iframe과 안쪽 iframe에 보낸 명령만 실패한다', async () => {
  const t = rig()
  t.target('attachedToTarget', 'a')
  t.target('attachedToTarget', 'a1', 'a')
  t.target('attachedToTarget', 'b')
  const [a, a1, b, top] = [
    t.cdp.send('A', {}, 'a'),
    t.cdp.send('A1', {}, 'a1'),
    t.cdp.send('B', {}, 'b'),
    t.cdp.send('T'),
  ]
  t.target('detachedFromTarget', 'a')
  await expect(a).rejects.toThrow('사라졌다')
  await expect(a1).rejects.toThrow('사라졌다')
  t.answer.get('B')!(1)
  t.answer.get('T')!(2)
  expect(await Promise.all([b, top])).toEqual([1, 2])
})

test('여러 번 붙어도 디버거를 듣는 것은 하나다', () => {
  const t = rig()
  const before = t.dbg.listenerCount('message')
  for (let i = 0; i < 20; i++) cdpOf(t.dbg)
  expect(t.dbg.listenerCount('message')).toBe(before)
})
