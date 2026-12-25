import {
  alertText,
  DEFAULT_SETTINGS,
  type AgentSummary,
  type Alert,
  type BrowserSpaceView,
  type ComputerAsk,
  type PitterSettings,
  type Workflow,
  type WorkflowRun,
} from '@pitter/protocol'
import { expect, test } from 'vitest'
import { Alerter } from '../src/remote/alerts.js'

function setup(settings: Partial<PitterSettings> = {}) {
  const sent: Alert[] = []
  const desktop: { title: string; body: string; tag: string }[] = []
  let now = new Date(2026, 11, 19, 12, 0).getTime()
  const a = new Alerter({
    settings: () => ({ ...DEFAULT_SETTINGS, ...settings }),
    push: { send: async (x: Alert) => void sent.push(x) },
    desktop: (t) => desktop.push(t),
    lang: () => 'en',
    now: () => now,
    sessionName: (s) => (s.sessionId === 's1' ? 'Seoha' : s.title),
    botName: (s) => (s.sessionId === 's1' ? 'Seoha' : undefined),
  })
  return { a, sent, desktop, advance: (ms: number) => (now += ms) }
}

const ses = (sessionId: string, status: AgentSummary['status']): AgentSummary => ({
  hostId: 'h1',
  sessionId,
  worktreeId: 'w',
  agent: 'claude',
  status,
  title: `T-${sessionId}`,
  updatedAt: 1,
})

test('첫 목록은 기준선이라 이미 기다리는 세션에 알림을 쏟지 않는다', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'attention'), ses('s2', 'working')])
  expect(t.sent).toEqual([])
})

test('attention이 되면 Needs you, working에서 idle이 되면 Work done', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'working'), ses('s2', 'working')])
  t.a.onAgents('h1', [ses('s1', 'attention'), ses('s2', 'idle')])
  expect(t.sent).toEqual([
    {
      kind: 'needsYou',
      name: 'Seoha',
      bot: 'Seoha',
      session: { hostId: 'h1', sessionId: 's1' },
      tag: 'session-h1-s1',
    },
    { kind: 'workDone', name: 'T-s2', session: { hostId: 'h1', sessionId: 's2' }, tag: 'session-h1-s2' },
  ])
  expect(t.desktop.map((d) => d.title)).toEqual(['Seoha needs you', 'T-s2 finished'])
})

test('목록에서 잠깐 빠졌다 돌아와도 다시 알리지 않는다', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [])
  t.a.onAgents('h1', [ses('s1', 'working')])
  expect(t.sent).toEqual([])
})

test('끈 항목은 폰과 맥 모두 보내지 않는다', () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, needsYou: false } })
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [ses('s1', 'attention')])
  expect(t.sent).toEqual([])
  expect(t.desktop).toEqual([])
})

test('같은 알림은 60초 안에 다시 보내지 않는다', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [ses('s1', 'attention')])
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [ses('s1', 'attention')])
  expect(t.sent).toHaveLength(1)
  t.advance(61_000)
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [ses('s1', 'attention')])
  expect(t.sent).toHaveLength(2)
})

const wf: Workflow = {
  id: 'w1',
  scope: 'team',
  ownerId: 't1',
  name: 'Release',
  on: true,
  nodes: [
    { id: 'n1', kind: 'trigger.manual', title: 'Manual', sub: '', x: 0, y: 0, config: {} },
    { id: 'n2', kind: 'action.git', title: 'Push branch', sub: '', x: 0, y: 0, config: {} },
    { id: 'n3', kind: 'human.check', title: 'Check', sub: '', x: 0, y: 0, config: {} },
  ],
  edges: [],
  updatedAt: 1,
}
const run = (over: Partial<WorkflowRun>): WorkflowRun => ({
  id: 'r1',
  workflowId: 'w1',
  number: 1,
  trigger: 'Manual',
  ticketId: null,
  status: 'running',
  steps: {},
  startedAt: 1,
  ...over,
})

test('실행이 결정을 기다리기 시작하면 Inbox, Git·PR 단계가 끝나면 push·PR', () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, pushPr: true } })
  t.a.onWorkflows({ workflows: [wf], runs: [] })
  t.a.onWorkflows({ workflows: [wf], runs: [run({ steps: { n1: 'done', n2: 'running' } })] })
  t.a.onWorkflows({ workflows: [wf], runs: [run({ steps: { n1: 'done', n2: 'done' } })] })
  const need = { nodeId: 'n3', prompt: 'Ship it?', options: ['Approve', 'Reject'] }
  t.a.onWorkflows({ workflows: [wf], runs: [run({ status: 'waiting', steps: { n2: 'done', n3: 'waiting' }, need })] })
  t.a.onWorkflows({ workflows: [wf], runs: [run({ status: 'waiting', steps: { n2: 'done', n3: 'waiting' }, need })] })
  expect(t.sent).toEqual([
    { kind: 'pushPr', name: 'Release', detail: 'Push branch', run: 'r1', tag: 'run-r1-n2' },
    { kind: 'inbox', name: 'Release', detail: 'Ship it?', run: 'r1', tag: 'run-r1-n3' },
  ])
})

test('첫 워크플로우 스냅샷의 기다리는 실행은 기준선이다', () => {
  const t = setup()
  const need = { nodeId: 'n3', prompt: 'Ship it?', options: ['Approve'] }
  t.a.onWorkflows({ workflows: [wf], runs: [run({ status: 'waiting', need })] })
  expect(t.sent).toEqual([])
})

test('Phone alert 노드는 끈 항목과 무관하게 보낸다', () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, needsYou: false, workDone: false, inbox: false } })
  t.a.onNotice('KRL-1 is done')
  expect(t.sent).toEqual([{ kind: 'phone', detail: 'KRL-1 is done', tag: expect.stringMatching(/^notice-/) }])
})

test('사용량 창이 80%를 넘을 때 한 번, 내려갔다 다시 넘으면 다시', () => {
  const t = setup()
  const u = (pct: number) => [
    { engine: 'claude' as const, status: 'ok' as const, windows: [{ kind: 'weekly' as const, usedPercent: pct }] },
  ]
  t.a.onUsage('h1', 'MacBook', u(70))
  t.a.onUsage('h1', 'MacBook', u(81))
  t.a.onUsage('h1', 'MacBook', u(85))
  t.advance(61_000)
  t.a.onUsage('h1', 'MacBook', u(50))
  t.a.onUsage('h1', 'MacBook', u(90))
  expect(t.sent.map((s) => s.kind)).toEqual(['alert80', 'alert80'])
  expect(t.sent[0]).toMatchObject({ name: 'MacBook', detail: 'Claude weekly 81%' })
})

test('빈 목록 뒤에 처음 보이는 세션도 기준선이다(목록이 스냅샷보다 먼저 올 때)', () => {
  const t = setup()
  t.a.onAgents('h1', [])
  t.a.onAgents('h1', [ses('s1', 'attention'), ses('s2', 'idle')])
  expect(t.sent).toEqual([])
})

const asking = (ask?: BrowserSpaceView['ask'], over: Partial<BrowserSpaceView> = {}): BrowserSpaceView => ({
  id: 'sp_a',
  name: '요금제 조사',
  state: ask ? 'waiting' : 'agent',
  running: false,
  pages: [],
  ...(ask ? { ask } : {}),
  ...over,
})

test('답이 필요한 공간을 요청마다 한 번 알린다', () => {
  const t = setup()
  t.a.onSpaces([asking()])
  expect(t.sent).toEqual([])
  const first = { id: 'a1', kind: 'handoff', reason: '로그인해 주세요' } as const
  t.a.onSpaces([asking(first, { who: '서하' })])
  t.advance(120_000)
  t.a.onSpaces([asking(first, { who: '서하' })])
  expect(t.sent).toEqual([
    {
      kind: 'needsYou',
      name: '서하',
      bot: '서하',
      detail: '로그인해 주세요',
      ask: 'handoff',
      space: 'sp_a',
      tag: 'space-sp_a-a1',
    },
  ])
  // 새 요청이면 바로 또 알린다. 이름을 모르면 이름 없이 보낸다.
  t.a.onSpaces([asking({ id: 'a2', kind: 'login', site: 'example.com' })])
  expect(t.sent[1]).toEqual({
    kind: 'needsYou',
    detail: 'example.com',
    ask: 'login',
    space: 'sp_a',
    tag: 'space-sp_a-a2',
  })
  expect(t.desktop[1]).toMatchObject({ title: 'An agent needs you', body: expect.stringContaining('example.com') })
})

test('알림을 끄면 답이 필요한 공간도 알리지 않는다', () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, needsYou: false } })
  t.a.onSpaces([asking({ id: 'a1', kind: 'permission', site: 'example.com', what: ['camera'] })])
  expect(t.sent).toEqual([])
})

test('터미널 에이전트는 일을 마쳤다고 알렸을 때만 Work done을 보낸다', () => {
  const t = setup()
  const term = (status: AgentSummary['status'], done?: true): AgentSummary => ({
    ...ses('krill:s1', status),
    terminalId: 'krill:s1',
    ...(done ? { done } : {}),
  })
  t.a.onAgents('h1', [term('working')])
  t.a.onAgents('h1', [term('idle')])
  expect(t.sent).toEqual([])
  t.a.onAgents('h1', [term('working')])
  t.a.onAgents('h1', [term('attention')])
  t.a.onAgents('h1', [term('working')])
  t.a.onAgents('h1', [term('idle', true)])
  expect(t.sent.map((a) => a.kind)).toEqual(['needsYou', 'workDone'])
})

test('앱 조작 부탁은 카드마다 한 번 알리고, 에이전트가 쓴 이유는 넣지 않는다', () => {
  const t = setup()
  const ask = (id: string, over: object = {}): ComputerAsk => ({
    id,
    kind: 'use',
    session: { hostId: 'h1', sessionId: 's1' },
    hostId: 'h2',
    host: '맥미니',
    app: { id: 'com.apple.Numbers', name: 'Numbers' },
    reason: '비밀 이유',
    running: true,
    browser: false,
    ...(over as object),
  })
  t.a.onComputer([ask('c1')], () => '서하')
  t.a.onComputer([ask('c1')], () => '서하')
  expect(t.sent).toEqual([
    {
      kind: 'needsYou',
      name: '서하',
      bot: 'Seoha',
      session: { hostId: 'h1', sessionId: 's1' },
      detail: 'Numbers · 맥미니',
      ask: 'use',
      chat: { hostId: 'h1', sessionId: 's1' },
      tag: 'computer-c1',
    },
  ])
  t.a.onComputer([], () => undefined)
  t.a.onComputer([ask('c2', { kind: 'front', action: 'click' })], () => undefined)
  expect(t.sent[1]).toMatchObject({ ask: 'front', tag: 'computer-c2' })
  expect(t.sent[1]).not.toHaveProperty('name')
  expect(alertText('ko', t.sent[0]!).body).toBe('Numbers · 맥미니 앱을 조작하고 싶어 해요.')
  expect(alertText('ko', t.sent[1]!).body).toBe('Numbers · 맥미니 창을 잠깐 앞으로 가져오고 싶어 해요.')
  expect(alertText('en', t.sent[0]!).body).toBe('Wants to control Numbers · 맥미니.')
  expect(alertText('en', t.sent[1]!).body).toBe('Wants to bring Numbers · 맥미니 to the front for a moment.')
})

test('상태 구독이 복구되면 마지막으로 확인한 상태와 비교한다', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'working'), ses('s2', 'attention')])
  t.a.onAgents('h1', [ses('s1', 'unknown'), ses('s2', 'unknown')])
  t.a.onAgents('h1', [ses('s1', 'idle'), ses('s2', 'attention')])
  expect(t.sent.map((a) => a.kind)).toEqual(['workDone'])
})

test('터미널 벨은 켰을 때만 알리고, 여러 화면이 알려도 5초에 한 번이다', async () => {
  const off = setup()
  const find = async () => ({ worktree: 'feat/x', title: 'zsh' })
  await off.a.onBell('h1-t', find)
  expect(off.sent).toEqual([])
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, bell: true } })
  await Promise.all([t.a.onBell('h1-t', find), t.a.onBell('h1-t', find)])
  expect(t.sent).toEqual([{ kind: 'bell', name: 'feat/x', detail: 'zsh', tag: 'bell-h1-t' }])
  t.advance(4000)
  await t.a.onBell('h1-t', find)
  expect(t.sent).toHaveLength(1)
  t.advance(1000)
  await t.a.onBell('h1-t', async () => Promise.reject(new Error('끊김')))
  expect(t.sent[1]).toEqual({ kind: 'bell', tag: 'bell-h1-t' })
})
