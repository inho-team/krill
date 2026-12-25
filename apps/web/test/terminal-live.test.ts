import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'
test('새 연결은 이전 구독을 무시하고 같은 연결의 겹치는 행만 재사용한다', () => {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.start()
  const ref = { hostId: 'h1', terminalId: 't1' }
  const binding = { sessionId: 's', incarnation: 'i' }
  const receive = vi.fn()
  const stop = store.watchTerminalChat(ref, binding, 'a'.repeat(64), receive)
  const last = () => {
    const request = fake.sent.at(-1)
    if (request?.type !== 'terminal.watchChat') throw new Error('구독이 없습니다.')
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
