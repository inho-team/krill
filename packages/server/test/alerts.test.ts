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

test('the first list is a baseline, so sessions already waiting do not cause a flood of alerts', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'attention'), ses('s2', 'working')])
  expect(t.sent).toEqual([])
})

test('attention gives Needs you, and working to idle gives Work done', () => {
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

test('does not alert again when a session drops out of the list for a moment and comes back', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [])
  t.a.onAgents('h1', [ses('s1', 'working')])
  expect(t.sent).toEqual([])
})

test('an item that is turned off goes to neither the phone nor the Mac', () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, needsYou: false } })
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [ses('s1', 'attention')])
  expect(t.sent).toEqual([])
  expect(t.desktop).toEqual([])
})

test('does not send the same alert again within 60 seconds', () => {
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

test('Inbox when a run starts waiting for a decision, push and PR when a Git or PR step ends', () => {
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

test('waiting runs in the first workflow snapshot are the baseline', () => {
  const t = setup()
  const need = { nodeId: 'n3', prompt: 'Ship it?', options: ['Approve'] }
  t.a.onWorkflows({ workflows: [wf], runs: [run({ status: 'waiting', need })] })
  expect(t.sent).toEqual([])
})

test('a Phone alert node is sent regardless of the items turned off', () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, needsYou: false, workDone: false, inbox: false } })
  t.a.onNotice('PIT-1 is done')
  expect(t.sent).toEqual([{ kind: 'phone', detail: 'PIT-1 is done', tag: expect.stringMatching(/^notice-/) }])
})

test('alerts once when a usage window passes 80%, and again after it drops and passes again', () => {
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

test('a session first seen after an empty list is also a baseline (when the list arrives before the snapshot)', () => {
  const t = setup()
  t.a.onAgents('h1', [])
  t.a.onAgents('h1', [ses('s1', 'attention'), ses('s2', 'idle')])
  expect(t.sent).toEqual([])
})

const asking = (ask?: BrowserSpaceView['ask'], over: Partial<BrowserSpaceView> = {}): BrowserSpaceView => ({
  id: 'sp_a',
  name: 'plan research',
  state: ask ? 'waiting' : 'agent',
  running: false,
  pages: [],
  ...(ask ? { ask } : {}),
  ...over,
})

test('alerts once per request for a space that needs an answer', () => {
  const t = setup()
  t.a.onSpaces([asking()])
  expect(t.sent).toEqual([])
  const first = { id: 'a1', kind: 'handoff', reason: 'Please log in' } as const
  t.a.onSpaces([asking(first, { who: 'Seoha' })])
  t.advance(120_000)
  t.a.onSpaces([asking(first, { who: 'Seoha' })])
  expect(t.sent).toEqual([
    {
      kind: 'needsYou',
      name: 'Seoha',
      bot: 'Seoha',
      detail: 'Please log in',
      ask: 'handoff',
      space: 'sp_a',
      tag: 'space-sp_a-a1',
    },
  ])
  // A new request alerts again at once. If the name is unknown it is sent without a name.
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

test('with alerts off, a space that needs an answer does not alert either', () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, needsYou: false } })
  t.a.onSpaces([asking({ id: 'a1', kind: 'permission', site: 'example.com', what: ['camera'] })])
  expect(t.sent).toEqual([])
})

test('a terminal agent sends Work done only when it reported that it finished', () => {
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

test('a request to control an app alerts once per card and leaves out the reason the agent wrote', () => {
  const t = setup()
  const ask = (id: string, over: object = {}): ComputerAsk => ({
    id,
    kind: 'use',
    session: { hostId: 'h1', sessionId: 's1' },
    hostId: 'h2',
    host: 'remote-mac',
    app: { id: 'com.apple.Numbers', name: 'Numbers' },
    reason: 'secret reason',
    running: true,
    browser: false,
    ...(over as object),
  })
  t.a.onComputer([ask('c1')], () => 'Seoha')
  t.a.onComputer([ask('c1')], () => 'Seoha')
  expect(t.sent).toEqual([
    {
      kind: 'needsYou',
      name: 'Seoha',
      bot: 'Seoha',
      session: { hostId: 'h1', sessionId: 's1' },
      detail: 'Numbers · remote-mac',
      ask: 'use',
      chat: { hostId: 'h1', sessionId: 's1' },
      tag: 'computer-c1',
    },
  ])
  t.a.onComputer([], () => undefined)
  t.a.onComputer([ask('c2', { kind: 'front', action: 'click' })], () => undefined)
  expect(t.sent[1]).toMatchObject({ ask: 'front', tag: 'computer-c2' })
  expect(t.sent[1]).not.toHaveProperty('name')
  expect(alertText('ko', t.sent[0]!).body).toBe('Numbers · remote-mac 앱을 조작하고 싶어 해요.')
  expect(alertText('ko', t.sent[1]!).body).toBe('Numbers · remote-mac 창을 잠깐 앞으로 가져오고 싶어 해요.')
  expect(alertText('en', t.sent[0]!).body).toBe('Wants to control Numbers · remote-mac.')
  expect(alertText('en', t.sent[1]!).body).toBe('Wants to bring Numbers · remote-mac to the front for a moment.')
})

test('when the status subscription recovers, compares with the last state seen', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'working'), ses('s2', 'attention')])
  t.a.onAgents('h1', [ses('s1', 'unknown'), ses('s2', 'unknown')])
  t.a.onAgents('h1', [ses('s1', 'idle'), ses('s2', 'attention')])
  expect(t.sent.map((a) => a.kind)).toEqual(['workDone'])
})

test('the terminal bell alerts only when turned on, and once per 5 seconds even if several screens report it', async () => {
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
  await t.a.onBell('h1-t', async () => Promise.reject(new Error('disconnected')))
  expect(t.sent[1]).toEqual({ kind: 'bell', tag: 'bell-h1-t' })
})
