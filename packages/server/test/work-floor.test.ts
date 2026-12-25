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
    task: (_h, id) => (id === 'a' ? '소개 페이지' : undefined),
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

test('보는 화면이 있을 때만 구독하고, 둘이 봐도 세션마다 한 번만 구독한다', async () => {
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
      task: '소개 페이지',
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

test('새 턴에서는 앞 턴의 파일을 비우고, 바뀐 내용은 0.5초에 한 번만 보낸다', async () => {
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
  sink.onBatch({ items: [{ id: '2', revision: 1, kind: 'user', turnId: 'next', text: '다음' }], removed: [] })
  sink.onBatch({ items: [tool], removed: [] })
  await t.tick()
  expect(t.got).toHaveLength(n + 1)
  expect(t.got.at(-1)).toMatchObject([{ files: [], fileCount: 0, tool: { name: 'Bash', target: 'pnpm test' } }])
})

test('정한 수까지만 자세히 읽고, 최근 순서가 바뀌어도 읽던 채팅을 갈아타지 않는다', async () => {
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
  // 자리가 나면 읽기 시작한다.
  t.set(all.map((s) => (s.sessionId === 's0' ? { ...s, status: 'idle' } : s)))
  await t.tick()
  expect(t.open()).toContain(last)
  expect(t.open()).not.toContain('s0')
})

test('끝난 카드는 고친 파일과 함께 10분 남고, 처음부터 쉬던 채팅은 나오지 않는다', async () => {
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

test('보는 화면이 없는 동안 끝난 일도 열면 나온다', async () => {
  const t = setup()
  t.set([session('a')])
  t.set([session('a', { status: 'idle' })])
  t.watch()
  expect(t.got[0]).toMatchObject([{ sessionId: 'a', state: 'done' }])
})

test('기다리는 승인을 한 줄로 주고, 연결이 끊기면 작업 중으로 보이지 않는다', async () => {
  const t = setup()
  t.set([session('a', { status: 'attention' })])
  t.watch()
  await t.tick()
  t.page('a', [
    {
      id: 'p',
      revision: 1,
      kind: 'approval',
      approval: { title: 'Bash', detail: 'git push', options: [], state: 'pending' },
    },
  ])
  await t.tick()
  expect(t.got.at(-1)).toMatchObject([{ state: 'attention', ask: 'git push' }])
  t.set([], false)
  await t.tick()
  expect(t.got.at(-1)).toMatchObject([{ sessionId: 'a', state: 'unknown' }])
  expect(t.got.at(-1)![0]).not.toHaveProperty('ask')
  // 다시 붙었는데 없는 세션은 닫힌 것이다.
  t.set([])
  await t.tick()
  expect(t.got.at(-1)).toEqual([])
})

test('읽지 못하면 표시하고 다시 붙는다', async () => {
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
