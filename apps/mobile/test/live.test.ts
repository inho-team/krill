import { ClientMessage, type AgentItem, type HostSummary, type ServerMessage } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Live } from '../src/state/live'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const ref = { hostId: 'pc', sessionId: 's' }
const say = (id: string, revision = 1, text = id): AgentItem => ({ id, revision, kind: 'assistant', text })
const approval: AgentItem = {
  id: 'p',
  revision: 3,
  kind: 'approval',
  approval: { title: 'push', options: [{ id: 'ok', label: 'Allow', intent: 'allow' }], state: 'pending' },
}
const hosts = (state: HostSummary['state']): ServerMessage => ({
  v: 1,
  type: 'hosts.changed',
  hosts: [{ id: 'pc', name: 'PC', isLocal: false, state }],
})
type Sent = ClientMessage & { reqId: string }

function setup() {
  const sent: Sent[] = []
  const live = new Live()
  const connect = () => {
    live.opened((m) => {
      sent.push(m as Sent)
      return true
    })
    live.receive(hosts('connected'))
  }
  connect()
  const last = () => sent.at(-1)!
  const count = (type: ClientMessage['type']) => sent.filter((m) => m.type === type).length
  const snapshot = (items: AgentItem[], working = false) =>
    live.receive({ v: 1, type: 'agent.snapshot', ...ref, items, working })
  return { live, sent, connect, last, count, snapshot }
}

test('a chat keeps only the highest revision of each item and unsubscribes when every screen viewing it closes', () => {
  const t = setup()
  const a = t.live.open(ref)
  const b = t.live.open(ref)
  expect(t.count('agent.attach')).toBe(1)
  t.snapshot([say('x', 2, 'new text')], true)
  t.live.receive({ v: 1, type: 'agent.items', ...ref, items: [say('x', 1, 'old text'), say('y')], removed: [] })
  expect(t.live.talk(ref)).toMatchObject({ phase: 'live', working: true, items: [{ text: 'new text' }, { id: 'y' }] })
  t.live.receive({ v: 1, type: 'agent.items', ...ref, items: [], removed: ['x'], working: false })
  expect(t.live.talk(ref)).toMatchObject({ working: false, items: [{ id: 'y' }] })
  a()
  a()
  expect(t.count('agent.detach')).toBe(0)
  b()
  expect(t.count('agent.detach')).toBe(1)
})

test('keeps received messages on a disconnect and fetches the question list and chat again on reconnecting', () => {
  const t = setup()
  t.live.open(ref)
  t.snapshot([say('x')])
  t.live.closed()
  expect(t.live.talk(ref)).toMatchObject({ phase: 'loading', items: [{ id: 'x' }] })
  t.connect()
  expect(t.count('asks.watch')).toBe(2)
  expect(t.count('agent.attach')).toBe(2)
})

test('resubscribes at intervals when a subscription drops, but not to a chat that ended normally', () => {
  const t = setup()
  t.live.open(ref)
  t.live.receive({ v: 1, type: 'agent.ended', ...ref, reason: 'closed 1006' })
  expect(t.live.talk(ref).phase).toBe('ended')
  vi.advanceTimersByTime(1000)
  expect(t.count('agent.attach')).toBe(2)
  t.live.receive({ v: 1, type: 'agent.ended', ...ref, reason: 'end' })
  vi.advanceTimersByTime(60_000)
  expect(t.count('agent.attach')).toBe(2)
})

test('sorts out the results of a reply, without showing an unknown one as failed or sending it again', async () => {
  const t = setup()
  const ok = t.live.approve(ref, approval, 'ok')
  expect(t.last()).toMatchObject({ type: 'agent.approve', itemId: 'p', revision: 3, optionId: 'ok' })
  t.live.receive({ v: 1, type: 'agent.done', reqId: t.last().reqId })
  expect(await ok).toBe('sent')

  const gone = t.live.answer(ref, approval, [{ questionId: 'q', optionIds: ['a'] }])
  t.live.receive({ v: 1, type: 'error', reqId: t.last().reqId, code: 'request_gone', message: '' })
  expect(await gone).toBe('gone')

  const slow = t.live.approve(ref, approval, 'ok')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(await slow).toBe('unknown')

  const cut = t.live.approve(ref, approval, 'ok')
  const n = t.sent.length
  t.live.closed()
  expect(await cut).toBe('unknown')
  t.connect()
  expect(t.sent.slice(n).some((m) => m.type === 'agent.approve')).toBe(false)
})

test('says clearly that a message during a disconnect was not sent', async () => {
  const t = setup()
  t.live.closed()
  await expect(t.live.say(ref, 'Hello')).rejects.toMatchObject({ code: 'offline' })
  expect(await t.live.approve(ref, approval, 'ok')).toBe('failed')
  expect(t.count('agent.send')).toBe(0)
})

test('a new chat returns the session it created', async () => {
  const t = setup()
  const made = t.live.create({ hostId: 'pc', worktreeId: 'w', agent: 'claude', text: 'Do it', memberId: 'm' })
  expect(t.last()).toMatchObject({ type: 'agent.create', memberId: 'm', text: 'Do it' })
  t.live.receive({ v: 1, type: 'agent.created', reqId: t.last().reqId, hostId: 'pc', sessionId: 'new' })
  expect(await made).toEqual({ hostId: 'pc', sessionId: 'new' })
})

test("every message sent fits the server's format, and passing a whole item to answer includes only its address", () => {
  const t = setup()
  const ask = { ...ref, item: approval }
  t.live.open(ask)()
  void t.live.approve(ask, approval, 'ok')
  void t.live.answer(ask, approval, [{ questionId: 'q', optionIds: ['a'] }])
  void t.live.say(ask, 'Hello')
  void t.live.queue(ask, { op: 'resume' })
  void t.live.queue(ask, { op: 'move', messageId: 'a', side: 'before', anchorId: 'b' })
  void t.live.options(ask, 'claude')
  void t.live.setOption(ask, 'permissionMode', 'ask')
  t.live.stop(ask)
  void t.live.create({ hostId: 'pc', worktreeId: 'w', agent: 'claude', text: 'Do it' })
  void t.live.startAssistant('pc', 'Hello')
  expect(t.sent).toHaveLength(13)
  for (const m of t.sent) {
    expect(ClientMessage.safeParse(m).error).toBeUndefined()
    expect(m).not.toHaveProperty('item')
  }
})
