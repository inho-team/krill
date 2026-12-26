import type { AgentSummary, HostSummary } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { AgentStatusWatcher } from '../src/agents/agent-status.js'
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

function setup(terminals?: (hostId: string) => AgentSummary[]) {
  const fake = fakeOrca()
  const events: { hostId: string; sessions: string[]; available: string[] }[] = []
  const w = new AgentStatusWatcher({
    deps: fake.deps,
    connection: () => ({}),
    log: () => {},
    retryMs: 10,
    ...(terminals ? { terminals } : {}),
  })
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
  // The most recently changed session comes first. The device's agent list is given too.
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

test('asks again until the agent list is received', async () => {
  const { fake, w, events } = setup()
  const real = fake.deps.listAgents
  let left = 2
  fake.deps.listAgents = async (c) => {
    if (left-- > 0) throw new Error('disconnected')
    return real(c)
  }
  w.sync([host('h1')])
  await expect.poll(() => events.at(-1)?.available).toEqual(['claude', 'codex', 'pi'])
  expect(fake.statusSubs).toHaveLength(1)
})

test('says it is not ready until the first list of this subscription arrives', async () => {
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

test('merges terminal agents with chat sessions and keeps them when orca disconnects', async () => {
  const terminals: Record<string, AgentSummary[]> = {}
  const { fake, w, events } = setup((hostId) => terminals[hostId] ?? [])
  w.sync([host('h1')])
  await tick()
  fake.statusSubs[0]!.sink.onSnapshot([sum('a', 'idle', 1)])
  terminals.h1 = [sum('krill:s1', 'working', 5)]
  w.refresh('h1')
  expect(events.at(-1)?.sessions).toEqual(['krill:s1', 'a'])
  // find is used to look up the chat to send a message to. A terminal cannot be sent to as a chat.
  expect(w.find('h1', 'krill:s1')).toBeUndefined()
  expect(w.find('h1', 'a')?.status).toBe('idle')
  const count = events.length
  w.refresh('h1')
  expect(events).toHaveLength(count)
  w.sync([host('h1', 'disconnected')])
  expect(events.at(-1)?.sessions).toEqual(['krill:s1'])
  expect(w.hosts()).toEqual(['h1'])
  terminals.h1 = []
  w.refresh('h1')
  expect(events.at(-1)?.sessions).toEqual([])
  expect(w.hosts()).toEqual([])
})
test('ignores stale status and retired streams while recovering', async () => {
  const { fake, w } = setup()
  w.sync([host('h1')])
  await tick()
  const sink = fake.statusSubs[0]!.sink
  sink.onSnapshot([sum('a', 'working', 5)])
  sink.onStatus(sum('a', 'idle', 4))
  expect(w.list('h1')[0]?.status).toBe('working')
  sink.onEnd({ error: 'lost' })
  sink.onStatus(sum('a', 'idle', 6))
  expect(w.list('h1')[0]?.status).toBe('unknown')
  await new Promise((r) => setTimeout(r, 30))
  fake.statusSubs[1]!.sink.onSnapshot([sum('a', 'attention', 7)])
  expect(w.list('h1')[0]?.status).toBe('attention')
  w.stopAll()
})

test('on reconnecting, recovers only the chats missing from the subscription list', async () => {
  const { fake, w } = setup()
  w.sync([host('h1')])
  await tick()
  const sink = fake.statusSubs[0]!.sink
  sink.onSnapshot([sum('busy', 'working', 5)])
  const base = {
    agent: 'claude',
    worktreeId: 'wt-1',
    workspace: 'wt',
    repo: null,
    title: null,
    lastMessage: null,
    status: 'idle' as const,
    updatedAt: 2,
  }
  fake.deps.listOpenAgents = async () => ({
    truncated: false,
    agents: [
      { ...base, kind: 'chat', sessionId: 'missing' },
      { ...base, kind: 'chat', sessionId: 'busy' },
      { ...base, kind: 'terminal', sessionId: 'terminal' },
    ],
  })
  await w.reconcile('h1')
  expect(w.list('h1').map((s) => [s.sessionId, s.status])).toEqual([
    ['busy', 'working'],
    ['missing', 'idle'],
  ])
  w.stopAll()
})

test('marks the sessions of hidden repositories and tells again when hiding changes', async () => {
  const fake = fakeOrca()
  let hidden = false
  const w = new AgentStatusWatcher({
    deps: fake.deps,
    connection: () => ({}),
    log: () => {},
    hidden: (s) => hidden && s.sessionId === 'a',
  })
  const got: AgentSummary[][] = []
  w.on('agents', (_h: string, sessions: AgentSummary[]) => got.push(sessions))
  w.sync([host('h1')])
  await tick()
  fake.statusSubs[0]!.sink.onSnapshot([sum('a', 'idle', 2), sum('b')])
  expect(got.at(-1)!.map((s) => s.hidden)).toEqual([undefined, undefined])
  hidden = true
  w.rehide('h1')
  expect(got.at(-1)!.map((s) => s.hidden)).toEqual([true, undefined])
  // A tab that is already open can still find its session.
  expect(w.find('h1', 'a')).toBeDefined()
  w.stopAll()
})
