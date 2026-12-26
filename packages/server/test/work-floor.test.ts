import { AgentStatusWatcher } from '../src/agents/agent-status.js'
import type { AgentItem, AgentSummary, WorkCard } from '@pitter/protocol'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AgentRelay } from '../src/agents/agent-relay.js'
import { WORK_FOLLOWED, WORK_KEPT_MS, WorkFloor } from '../src/agents/work-floor.js'
import { fakeOrca } from './fake-orca.js'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const session = (sessionId: string, more: Partial<AgentSummary> = {}): AgentSummary => ({
  hostId: 'h',
  sessionId,
  worktreeId: 'w',
  agent: 'claude',
  status: 'working',
  title: sessionId,
  updatedAt: 0,
  ...more,
})
const edit = (id: string, path: string, turnId = 't'): AgentItem => ({
  id,
  revision: 1,
  kind: 'diff',
  turnId,
  activity: { edits: [{ path, added: 2, removed: 1 }] },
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
  let ready = true
  const watcher = Object.assign(new EventEmitter(), {
    hosts: () => (ready ? ['h'] : []),
    list: () => list,
    ready: () => ready,
  })
  const floor = new WorkFloor({
    watcher: watcher as never,
    relay,
    task: (_h, id) => (id === 'a' ? 'About page' : undefined),
    log: () => {},
  })
  const got: WorkCard[][] = []
  const set = (next: AgentSummary[], up = true) => {
    list = next
    ready = up
    watcher.emit('agents', 'h', next, [])
  }
  const tick = (ms = 500) => vi.advanceTimersByTimeAsync(ms)
  const open = () => fake.agentStreams.filter((s) => !s.closed).map((s) => s.sessionId)
  const page = (id: string, items: AgentItem[]) =>
    fake.agentStreams.findLast((s) => s.sessionId === id)!.sink.onPage({ items, fence: 1, working: true })
  return { fake, floor, got, set, tick, open, page, watch: () => floor.watch((c) => got.push(c)) }
}

test('subscribes only while a screen is watching, and only once per session even when two watch', async () => {
  const t = setup()
  t.set([session('a')])
  await t.tick()
  expect(t.fake.agentStreams).toHaveLength(0)
  const stop = t.watch()
  const stop2 = t.watch()
  await t.tick()
  expect(t.open()).toEqual(['a'])
  t.page('a', [edit('1', 'x.ts'), edit('2', 'x.ts'), edit('3', 'y.ts')])
  await t.tick()
  expect(t.got.at(-1)).toMatchObject([
    {
      sessionId: 'a',
      state: 'working',
      task: 'About page',
      fileCount: 2,
      files: [
        { path: 'y.ts', added: 2, removed: 1 },
        { path: 'x.ts', added: 4, removed: 2 },
      ],
    },
  ])
  stop()
  expect(t.open()).toEqual(['a'])
  stop2()
  expect(t.open()).toEqual([])
})

test('a new turn clears the files of the previous turn, and changes are sent only once per 0.5 seconds', async () => {
  const t = setup()
  t.set([session('a')])
  t.watch()
  await t.tick()
  t.page('a', [edit('1', 'x.ts')])
  await t.tick()
  const n = t.got.length
  const { sink } = t.fake.agentStreams[0]!
  const tool: AgentItem = {
    id: '3',
    revision: 1,
    kind: 'tool',
    turnId: 'next',
    tool: { name: 'Bash', input: `pnpm test\n${'x'.repeat(300)}`, state: 'running' },
  }
  sink.onBatch({ items: [{ id: '2', revision: 1, kind: 'user', turnId: 'next', text: 'next' }], removed: [] })
  sink.onBatch({ items: [tool], removed: [] })
  await t.tick()
  expect(t.got).toHaveLength(n + 1)
  expect(t.got.at(-1)).toMatchObject([{ files: [], fileCount: 0, tool: { name: 'Bash', target: 'pnpm test' } }])
})

test('reads in detail only up to a set number, and does not switch away from chats being read when the recent order changes', async () => {
  const t = setup()
  const all = Array.from({ length: WORK_FOLLOWED + 1 }, (_, i) => session(`s${i}`, { updatedAt: 100 - i }))
  t.set([...all, session('term', { terminalId: 'term', updatedAt: 999 })])
  t.watch()
  await t.tick()
  const last = `s${WORK_FOLLOWED}`
  expect(t.open()).toHaveLength(WORK_FOLLOWED)
  expect(t.open()).not.toContain(last)
  expect(t.open()).not.toContain('term')
  expect(t.got.at(-1)).toHaveLength(WORK_FOLLOWED + 2)
  t.set(all.map((s) => (s.sessionId === last ? { ...s, updatedAt: 500 } : s)))
  await t.tick()
  expect(t.fake.agentStreams).toHaveLength(WORK_FOLLOWED)
  // Starts reading when a slot opens.
  t.set(all.map((s) => (s.sessionId === 's0' ? { ...s, status: 'idle' } : s)))
  await t.tick()
  expect(t.open()).toContain(last)
  expect(t.open()).not.toContain('s0')
})

test('a finished card stays for 10 minutes with the files it edited, and a chat idle from the start does not appear', async () => {
  const t = setup()
  t.set([session('a'), session('rest', { status: 'idle' })])
  t.watch()
  await t.tick()
  t.page('a', [edit('1', 'x.ts')])
  t.set([session('a', { status: 'idle' })])
  await t.tick()
  expect(t.got.at(-1)).toMatchObject([{ sessionId: 'a', state: 'done', files: [{ path: 'x.ts' }] }])
  expect(t.got.at(-1)![0]!.endedAt).toBeTypeOf('number')
  await t.tick(WORK_KEPT_MS + 1000)
  expect(t.got.at(-1)).toEqual([])
})

test('work that ended while no screen was watching also appears when opened', async () => {
  const t = setup()
  t.set([session('a')])
  t.set([session('a', { status: 'idle' })])
  t.watch()
  expect(t.got[0]).toMatchObject([{ sessionId: 'a', state: 'done' }])
})

test('gives a waiting approval in one line, and does not look busy when the connection drops', async () => {
  const t = setup()
  t.set([session('a', { status: 'attention' })])
  t.watch()
  await t.tick()
  t.page('a', [
    {
      id: 'p',
      revision: 1,
      kind: 'approval',
      approval: { title: 'Bash', detail: '{\n  "command": "git push"\n}', options: [], state: 'pending' },
    },
  ])
  await t.tick()
  expect(t.got.at(-1)).toMatchObject([{ state: 'attention', ask: '{ "command": "git push" }' }])
  t.set([], false)
  await t.tick()
  expect(t.got.at(-1)).toMatchObject([{ sessionId: 'a', state: 'unknown' }])
  expect(t.got.at(-1)![0]).not.toHaveProperty('ask')
  // A session missing after attaching again has been closed.
  t.set([])
  await t.tick()
  expect(t.got.at(-1)).toEqual([])
})

test('marks what could not be read and attaches again', async () => {
  const t = setup()
  t.set([session('a')])
  t.watch()
  await t.tick()
  t.fake.agentStreams[0]!.sink.onEnd({ error: 'closed' })
  await t.tick()
  expect(t.got.at(-1)).toMatchObject([{ state: 'working', failed: true }])
  await t.tick(3000)
  expect(t.fake.agentStreams).toHaveLength(2)
  t.page('a', [edit('1', 'x.ts')])
  await t.tick()
  expect(t.got.at(-1)![0]).not.toHaveProperty('failed')
})

test('separates terminals of the same worktree without a conversation ID, and reflects done and ended separately', async () => {
  const fake = fakeOrca()
  const pane = (paneKey: string, status: 'idle' | 'attention' = 'attention') => ({
    kind: 'terminal' as const,
    paneKey,
    sessionId: null,
    worktreeId: 'w',
    agent: 'codex',
    status,
    title: null,
    workspace: 'videos',
    repo: null,
    lastMessage: 'Waiting',
    updatedAt: 1,
  })
  let agents = [pane('tab:a'), pane('tab:b')]
  fake.deps.listOpenAgents = async () => ({ agents, truncated: false })
  fake.deps.listTerminals = async () => [
    { handle: 'term_a', worktreeId: 'w', paneKey: 'tab:a', title: 'Shell', live: true },
    { handle: 'term_b', worktreeId: 'w', paneKey: 'tab:b', title: 'Shell', live: true },
    { handle: 'term_c', worktreeId: 'other', paneKey: 'tab:b', title: 'Shell', live: true },
  ]
  const watcher = new AgentStatusWatcher({ deps: fake.deps, connection: () => ({}), log: () => {} })
  const attach = vi.fn(async () => {})
  const floor = new WorkFloor({ watcher, relay: { attach, detach: vi.fn() }, task: () => undefined, log: () => {} })
  let cards: WorkCard[] = []
  const stop = floor.watch((list) => {
    cards = list
  })
  watcher.sync([{ id: 'h', name: 'h', state: 'connected', isLocal: false }])
  await vi.advanceTimersByTimeAsync(0)
  fake.statusSubs[0]!.sink.onSnapshot([])
  await vi.advanceTimersByTimeAsync(600)
  expect(watcher.list('h').map((s) => s.terminalId)).toEqual(['term_a', 'term_b'])
  expect(watcher.find('h', 'term_a')).toBeUndefined()
  expect(cards.map((c) => c.state)).toEqual(['attention', 'attention'])
  agents = [pane('tab:a', 'idle')]
  await vi.advanceTimersByTimeAsync(3000)
  expect(cards).toMatchObject([{ sessionId: 'term_a', state: 'done' }])
  expect(watcher.list('h').some((s) => s.status === 'attention')).toBe(false)
  agents = [pane('tab:b')]
  await vi.advanceTimersByTimeAsync(3000)
  expect(cards).toMatchObject([{ sessionId: 'term_b', state: 'attention' }])
  fake.deps.listOpenAgents = async () => {
    throw new Error('offline')
  }
  await vi.advanceTimersByTimeAsync(3000)
  expect(cards).toMatchObject([{ sessionId: 'term_b', state: 'unknown' }])
  expect(attach).not.toHaveBeenCalled()
  stop()
  watcher.stopAll()
})

test('makes no card for sessions of a hidden repository, and withdraws a card that was showing', async () => {
  const t = setup()
  t.set([session('a'), session('b', { hidden: true })])
  t.watch()
  await t.tick()
  expect(t.got.at(-1)!.map((c) => c.sessionId)).toEqual(['a'])
  t.set([session('a', { hidden: true })])
  await t.tick()
  expect(t.got.at(-1)).toEqual([])
})
