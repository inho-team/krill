import type { AgentSummary, HostSummary } from '@krill/protocol'
import { expect, test } from 'vitest'
import { AgentStatusWatcher } from '../src/agent-status.js'
import { fakeOrca } from './fake-orca.js'

const host = (id: string, state: HostSummary['state'] = 'connected'): HostSummary => ({
  id,
  name: id,
  isLocal: false,
  state,
})
const sum = (sessionId: string, status: AgentSummary['status'] = 'idle', updatedAt = 1): AgentSummary => ({
  hostId: 'h1',
  sessionId,
  worktreeId: 'wt-1',
  agent: 'claude',
  status,
  title: sessionId,
  updatedAt,
})
const tick = () => new Promise((r) => setTimeout(r, 0))

function setup() {
  const fake = fakeOrca()
  const events: { hostId: string; sessions: string[]; available: string[] }[] = []
  const w = new AgentStatusWatcher({ deps: fake.deps, connection: () => ({}), log: () => {}, retryMs: 10 })
  w.on('agents', (hostId: string, sessions: AgentSummary[], available: string[]) =>
    events.push({ hostId, sessions: sessions.map((s) => s.sessionId), available }),
  )
  return { fake, w, events }
}

test('publishes snapshot per host', async () => {
  const { fake, w, events } = setup()
  w.sync([host('h1'), host('h2', 'disconnected')])
  await tick()
  expect(fake.statusSubs.map((s) => s.hostId)).toEqual(['h1'])
  fake.statusSubs[0]!.sink.onSnapshot([sum('a', 'idle', 1), sum('b', 'working', 2)])
  // 최근에 바뀐 세션이 앞에 온다. 기기의 에이전트 목록도 함께 낸다.
  expect(events.at(-1)).toEqual({ hostId: 'h1', sessions: ['b', 'a'], available: ['claude', 'codex', 'pi'] })
  expect(w.list('h1').map((s) => s.sessionId)).toEqual(['b', 'a'])
})

test('applies status and removed', async () => {
  const { fake, w, events } = setup()
  w.sync([host('h1')])
  await tick()
  const sink = fake.statusSubs[0]!.sink
  sink.onSnapshot([sum('a')])
  sink.onStatus(sum('c', 'attention', 9))
  sink.onStatus(sum('a', 'working', 3))
  sink.onRemoved(['c'])
  expect(events.at(-1)?.sessions).toEqual(['a'])
  expect(w.list('h1')[0]?.status).toBe('working')
})

test('stops when host disconnects and resubscribes after end', async () => {
  const { fake, w, events } = setup()
  w.sync([host('h1')])
  await tick()
  fake.statusSubs[0]!.sink.onEnd({ error: 'boom' })
  await new Promise((r) => setTimeout(r, 30))
  expect(fake.statusSubs).toHaveLength(2)
  w.sync([host('h1', 'disconnected')])
  expect(fake.statusSubs[1]!.closed).toBe(true)
  expect(events.at(-1)).toEqual({ hostId: 'h1', sessions: [], available: [] })
})

test('이번 구독의 첫 목록을 받기 전에는 준비되지 않았다고 한다', async () => {
  const { fake, w } = setup()
  expect(w.ready('h1')).toBe(false)
  w.sync([host('h1')])
  await tick()
  expect(w.ready('h1')).toBe(false)
  fake.statusSubs[0]!.sink.onSnapshot([])
  expect(w.ready('h1')).toBe(true)
  fake.statusSubs[0]!.sink.onEnd({})
  expect(w.ready('h1')).toBe(false)
  w.stopAll()
})
