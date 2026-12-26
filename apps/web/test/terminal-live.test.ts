import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'
test('a new connection ignores the old subscription and reuses only overlapping rows from the same connection', () => {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.start()
  const ref = { hostId: 'h1', terminalId: 't1' }
  const binding = { sessionId: 's', incarnation: 'i' }
  const receive = vi.fn()
  const stop = store.watchTerminalChat(ref, binding, 'a'.repeat(64), receive)
  const last = () => {
    const request = fake.sent.at(-1)
    if (request?.type !== 'terminal.watchChat') throw new Error('No subscription.')
    return request.watchId
  }
  const watchId = last()
  const base = { v: 1, type: 'terminal.liveChat', ...ref, watchId, replace: false } as const
  const page = { ...binding, agent: 'claude', status: 'working' } as const
  const row = (id: string) => ({ id, kind: 'user' as const, text: id, revision: 0 })
  fake.emit({ ...base, conversation: { ...page, items: [row('a'), row('b')] } })
  fake.emit({ ...base, conversation: { ...page, items: [row('c')] }, reuse: { from: 1, count: 1, firstId: 'b' } })
  expect(receive).toHaveBeenLastCalledWith({ ...page, items: [row('b'), row('c')] }, false)
  fake.reconnect()
  const next = last()
  expect(next).not.toBe(watchId)
  fake.emit({ ...base, conversation: null })
  fake.emit({ ...base, watchId: next, hostId: 'other', conversation: null })
  expect(receive).toHaveBeenCalledTimes(2)
  fake.emit({ ...base, watchId: next, conversation: page, reuse: { from: 0, count: 1, firstId: 'b' } })
  expect(receive).toHaveBeenLastCalledWith(null, false)
  stop()
  expect(fake.sent.at(-1)).toMatchObject({ type: 'terminal.unwatchChat', watchId: next })
  fake.emit({ ...base, watchId: next, conversation: page })
  expect(receive).toHaveBeenCalledTimes(3)
})
