import type { AgentItem, AgentSummary, PendingAsk } from '@pitter/protocol'
import { EventEmitter } from 'node:events'
import { afterEach, expect, test, vi } from 'vitest'
import { AgentRelay } from '../src/agents/agent-relay.js'
import { AskWatcher } from '../src/agents/asks.js'
import { fakeOrca } from './fake-orca.js'

afterEach(() => void vi.useRealTimers())

const approval = (id: string, state: 'pending' | 'resolved' = 'pending', revision = 1): AgentItem => ({
  id,
  revision,
  kind: 'approval',
  approval: { title: 'git push', options: [{ id: 'ok', label: 'Allow', intent: 'allow' }], state },
})
const session = (sessionId: string, more: Partial<AgentSummary> = {}): AgentSummary => ({
  hostId: 'h',
  sessionId,
  worktreeId: 'w',
  agent: 'claude',
  status: 'attention',
  title: sessionId,
  updatedAt: 0,
  ...more,
})

function setup() {
  const fake = fakeOrca()
  const relay = new AgentRelay({
    deps: fake.deps,
    connection: () => ({}),
    capabilities: () => ['agent-session.subscribe-installs-host.v1'],
    clientId: 'x',
    log: () => {},
  })
  let list: AgentSummary[] = []
  const watcher = Object.assign(new EventEmitter(), { hosts: () => ['h'], list: () => list })
  const got: PendingAsk[][] = []
  const asks = new AskWatcher({ watcher: watcher as never, relay, log: () => {} })
  const set = (next: AgentSummary[]) => {
    list = next
    watcher.emit('agents', 'h', next, [])
  }
  const settle = () => new Promise((r) => setTimeout(r, 0))
  return { fake, relay, asks, got, set, settle }
}
const ids = (asks: PendingAsk[] | undefined) => asks?.map((a) => `${a.sessionId}/${a.item.id}`)

test('subscribes to sessions that need an answer only while a screen is watching, and gives only the waiting items', async () => {
  const t = setup()
  t.set([session('a')])
  expect(t.fake.agentStreams).toHaveLength(0)
  const stop = t.asks.watch((a) => t.got.push(a))
  await t.settle()
  expect(t.got).toEqual([[]])
  const { sink } = t.fake.agentStreams[0]!
  sink.onPage({
    items: [{ id: 'u', revision: 1, kind: 'user', text: 'please do it' }, approval('old', 'resolved'), approval('p')],
    fence: 3,
    working: true,
  })
  expect(ids(t.got.at(-1))).toEqual(['a/p'])
  // The fence to use for the answer is known even when no screen is attached to the chat.
  expect(t.relay.state('h', 'a').fence).toBe(3)
  const n = t.got.length
  sink.onBatch({ items: [{ id: 'x', revision: 1, kind: 'assistant', text: '…' }], removed: [] })
  expect(t.got).toHaveLength(n)
  sink.onBatch({ items: [approval('p', 'resolved', 2), approval('q')], removed: [] })
  expect(ids(t.got.at(-1))).toEqual(['a/q'])
  stop()
  expect(t.fake.agentStreams[0]!.closed).toBe(true)
})

test('does not subscribe to answered sessions or terminal agents', async () => {
  const t = setup()
  t.asks.watch((a) => t.got.push(a))
  t.set([session('a'), session('term', { terminalId: 'term' }), session('b', { status: 'working' })])
  await t.settle()
  expect(t.fake.agentStreams.map((s) => s.sessionId)).toEqual(['a'])
  t.fake.agentStreams[0]!.sink.onPage({ items: [approval('p')], fence: 1, working: true })
  t.set([session('a', { status: 'working' })])
  expect(t.got.at(-1)).toEqual([])
  expect(t.fake.agentStreams[0]!.closed).toBe(true)
})

test('drops a session from the list when its subscription breaks and attaches again; a second screen gets the current list at once', async () => {
  vi.useFakeTimers()
  const t = setup()
  t.set([session('a')])
  t.asks.watch((a) => t.got.push(a))
  await vi.advanceTimersByTimeAsync(0)
  t.fake.agentStreams[0]!.sink.onPage({ items: [approval('p')], fence: 1, working: true })
  const late: PendingAsk[][] = []
  t.asks.watch((a) => late.push(a))
  expect(ids(late[0])).toEqual(['a/p'])
  t.fake.agentStreams[0]!.sink.onEnd({ error: 'closed' })
  expect(t.got.at(-1)).toEqual([])
  await vi.advanceTimersByTimeAsync(3000)
  expect(t.fake.agentStreams).toHaveLength(2)
})
