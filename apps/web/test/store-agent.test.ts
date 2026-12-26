import type { AgentItem, ClientMessage } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { createPitterStore, type AgentTab, type AgentView } from '../src/api/store.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))
const types = (sent: ClientMessage[]) => sent.map((m) => m.type)

const item = (id: string, revision: number, text: string, kind: AgentItem['kind'] = 'assistant'): AgentItem => ({
  id,
  revision,
  kind,
  text,
})

async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  return { fake, store }
}

function viewLog() {
  const views: AgentView[] = []
  const ends: string[] = []
  return { views, ends, sink: { update: (v: AgentView) => views.push(v), ended: (r: string) => ends.push(r) } }
}

test('clears the Claude cache timer when work resumes or the session disappears', async () => {
  const { fake, store } = await setup()
  const emit = (sessions: ReturnType<typeof summary>[]) =>
    fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions, available: ['claude'] })
  const started = () => store.get().agents.h1?.[0]?.promptIdleAt
  emit([summary({ status: 'working' })])
  expect(started()).toBeUndefined()
  emit([summary()])
  const time = started()
  expect(time).toBeGreaterThan(0)
  emit([summary({ title: 'New title' })])
  expect(started()).toBe(time)
  emit([summary({ status: 'working' })])
  expect(started()).toBeUndefined()
  emit([summary()])
  expect(started()).toBeGreaterThan(0)
  emit([])
  expect(started()).toBeUndefined()
})

test('agents.changed fills agents per host', async () => {
  const { fake, store } = await setup()
  fake.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h1',
    sessions: [summary(), summary({ sessionId: 's2', status: 'attention' })],
    available: ['claude', 'codex'],
  })
  expect(store.get().agents.h1?.map((s) => s.sessionId)).toEqual(['s1', 's2'])
  expect(store.get().agentsAvailable.h1).toEqual(['claude', 'codex'])
})

test('startAgent opens tab then creates on first send', async () => {
  const { fake, store } = await setup()
  store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'claude')
  const tab = store.get().tabs[0] as AgentTab
  expect(tab).toMatchObject({ kind: 'agent', hostId: 'h1', worktreeId: 'wt-main', agent: 'claude' })
  expect(tab.sessionId).toBeUndefined()
  expect(store.get().activeTabId).toBe(tab.id)
  expect(types(fake.sent)).not.toContain('agent.create')

  store.setAgentOption(tab.id, 'model', 'opus')
  store.sendAgent(tab.id, 'hello')
  const create = fake.sent.find((m) => m.type === 'agent.create') as Extract<ClientMessage, { type: 'agent.create' }>
  expect(create).toMatchObject({ hostId: 'h1', worktreeId: 'wt-main', agent: 'claude', text: 'hello', model: 'opus' })
  fake.emit({ v: 1, type: 'agent.created', reqId: create.reqId, hostId: 'h1', sessionId: 's9' })
  await flush()
  expect((store.get().tabs[0] as AgentTab).sessionId).toBe('s9')
})

test('connectAgent applies snapshot then items by revision', async () => {
  const { fake, store } = await setup()
  store.attachAgent('h1', 's1')
  const { views, sink } = viewLog()
  store.connectAgent('h1', 's1', sink)
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.attach', hostId: 'h1', sessionId: 's1' })
  fake.emit({
    v: 1,
    type: 'agent.snapshot',
    hostId: 'h1',
    sessionId: 's1',
    items: [item('u1', 1, 'hi', 'user'), item('a1', 2, 'he')],
    working: true,
  })
  fake.emit({ v: 1, type: 'agent.items', hostId: 'h1', sessionId: 's1', items: [item('a1', 3, 'hello')], removed: [] })
  // Drop a lower revision.
  fake.emit({ v: 1, type: 'agent.items', hostId: 'h1', sessionId: 's1', items: [item('a1', 2, 'he')], removed: [] })
  fake.emit({
    v: 1,
    type: 'agent.items',
    hostId: 'h1',
    sessionId: 's1',
    items: [item('a2', 1, 'more')],
    removed: ['u1'],
    working: false,
    contextPercent: 38,
  })
  // Ignore another session's data.
  fake.emit({ v: 1, type: 'agent.items', hostId: 'h1', sessionId: 'sX', items: [item('z', 1, 'z')], removed: [] })
  const last = views.at(-1)!
  expect(last.items.map((i) => `${i.id}:${i.text}`)).toEqual(['a1:hello', 'a2:more'])
  expect(last.working).toBe(false)
  expect(last.contextPercent).toBe(38)
  expect(views[0]!.working).toBe(true)
})

test('reattaches agent tab after websocket reconnect', async () => {
  const { fake, store } = await setup()
  store.attachAgent('h1', 's1')
  const { sink } = viewLog()
  const session = store.connectAgent('h1', 's1', sink)
  fake.sent.length = 0
  fake.reconnect()
  expect(types(fake.sent)).toEqual(['agent.attach'])
  fake.sent.length = 0
  session.dispose()
  expect(types(fake.sent)).toEqual(['agent.detach'])
  fake.reconnect()
  expect(types(fake.sent)).toEqual(['agent.detach'])
})

test('approve sends option', async () => {
  const { fake, store } = await setup()
  store.attachAgent('h1', 's1')
  const tab = store.get().tabs[0] as AgentTab
  const done = store.approve(tab.id, 'ap1', 4, 'reject')
  expect(fake.sent.at(-1)).toEqual({
    v: 1,
    type: 'agent.approve',
    reqId: expect.any(String),
    hostId: 'h1',
    sessionId: 's1',
    itemId: 'ap1',
    revision: 4,
    optionId: 'reject',
  })
  const request = fake.sent.at(-1)!
  if (request.type !== 'agent.approve' || !request.reqId) throw new Error()
  fake.emit({ v: 1, type: 'agent.done', reqId: request.reqId })
  expect(await done).toBe(true)
})

test('attachAgent reuses an open tab and takes the summary title', async () => {
  const { fake, store } = await setup()
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude'] })
  store.attachAgent('h1', 's1')
  store.attachAgent('h1', 's1')
  expect(store.get().tabs).toHaveLength(1)
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', title: 'Fix the build', agent: 'claude' })
})

test('open in terminal attaches the returned terminal', async () => {
  const { fake, store } = await setup()
  store.attachAgent('h1', 's1')
  const tab = store.get().tabs[0] as AgentTab
  store.openAgentTerminal(tab.id)
  const req = fake.sent.find((m) => m.type === 'agent.terminal') as { reqId: string }
  fake.emit({ v: 1, type: 'agent.terminalOpened', reqId: req.reqId, hostId: 'h1', terminalId: 'term-7' })
  await flush()
  const tabs = store.get().tabs
  expect(tabs).toHaveLength(2)
  expect(tabs[1]).toMatchObject({ kind: 'terminal', panes: [{ hostId: 'h1', terminalId: 'term-7' }] })
})

test('agentOptions resolves with models', async () => {
  const { fake, store } = await setup()
  store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'codex')
  const tab = store.get().tabs[0] as AgentTab
  const p = store.agentOptions(tab.id)
  const req = fake.sent.find((m) => m.type === 'agent.options') as Extract<ClientMessage, { type: 'agent.options' }>
  expect(req).toMatchObject({ hostId: 'h1', agent: 'codex', worktreeId: 'wt-main' })
  fake.emit({
    v: 1,
    type: 'agent.optionsResult',
    reqId: req.reqId,
    models: [{ id: 'm1', label: 'M1', isDefault: true, efforts: [] }],
    current: {},
    permissionModes: ['ask'],
  })
  await expect(p).resolves.toMatchObject({ models: [{ id: 'm1' }] })
})

test('agent tab title follows the session title', async () => {
  const { fake, store } = await setup()
  store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'claude')
  store.sendAgent(store.get().tabs[0]!.id, 'hello')
  const create = fake.sent.find((m) => m.type === 'agent.create') as { reqId: string }
  fake.emit({ v: 1, type: 'agent.created', reqId: create.reqId, hostId: 'h1', sessionId: 's9' })
  await flush()
  fake.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h1',
    sessions: [summary({ sessionId: 's9', title: 'hello' })],
    available: ['claude'],
  })
  expect(store.get().tabs[0]).toMatchObject({ title: 'hello' })
})

test('second send while creating does not create twice', async () => {
  const { fake, store } = await setup()
  store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'claude')
  const id = store.get().tabs[0]!.id
  store.sendAgent(id, 'first')
  store.sendAgent(id, 'second')
  expect(types(fake.sent).filter((t) => t === 'agent.create')).toHaveLength(1)
  expect(store.get().tabs[0]).toMatchObject({ pendingText: 'first' })
})

test('pending agent requests fail after websocket reconnect', async () => {
  const { fake, store } = await setup()
  store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'claude')
  const id = store.get().tabs[0]!.id
  store.sendAgent(id, 'first')
  const options = store.agentOptions(id)
  fake.reconnect()
  await expect(options).rejects.toThrow()
  await flush()
  expect((store.get().tabs[0] as AgentTab).pendingText).toBeUndefined()
  expect(store.get().notices.length).toBeGreaterThan(0)
  store.sendAgent(id, 'again')
  expect(types(fake.sent).filter((t) => t === 'agent.create')).toHaveLength(2)
})

test('a new tab applies its own choice before the shared run location', async () => {
  const { fake, store } = await setup()
  const ref = { hostId: 'h1', worktreeId: 'wt-main' }
  const prefs = { agentDefaultSurface: 'terminal' as const, nativeChatProviders: { claude: true } }
  await store.launchAgent(ref, 'claude', prefs)
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', agent: 'claude' })
  const opened = store.launchAgent(ref, 'codex', prefs)
  const msg = fake.sent.find((m) => m.type === 'agent.startTerminal')!
  expect(msg).toMatchObject({ ...ref, agent: 'codex' })
  if (msg.type !== 'agent.startTerminal') throw new Error('missing launch')
  fake.emit({ v: 1, type: 'agent.terminalOpened', hostId: 'h1', reqId: msg.reqId, terminalId: 'term-launch' })
  await opened
  expect(store.get().tabs[1]).toMatchObject({ kind: 'terminal', panes: [{ terminalId: 'term-launch' }] })
})

test('does not carry the old reasoning effort to a new model, or apply a model the open session rejected to the tab', async () => {
  const { fake, store } = await setup()
  const tab = store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'codex')
  await store.setAgentOption(tab, 'model', 'a')
  await store.setAgentOption(tab, 'effort', 'high')
  await store.setAgentOption(tab, 'model', 'b')
  store.sendAgent(tab, 'hello')
  const first = fake.sent.find((m) => m.type === 'agent.create')!
  if (first.type !== 'agent.create') throw new Error('missing create')
  expect(first.model).toBe('b')
  expect(first.effort).toBeUndefined()
  fake.emit({ v: 1, type: 'agent.created', reqId: first.reqId, hostId: 'h1', sessionId: 's9' })
  await flush()
  const change = store.setAgentOption(tab, 'model', 'c')
  const request = fake.sent.find((m) => m.type === 'agent.setOption')
  if (request?.type !== 'agent.setOption' || !request.reqId) throw new Error('missing request')
  fake.emit({ v: 1, type: 'error', code: 'rejected', message: 'unknown model', reqId: request.reqId })
  expect(await change).toBe(false)
  expect(store.get().tabs[0]).toMatchObject({ model: 'b' })
  expect(store.get().notices.at(-1)?.message).toBe('unknown model')
})
test('an item deleted or edited while older messages load does not come back', async () => {
  const { fake, store } = await setup()
  const { sink, views } = viewLog()
  const ref = { v: 1 as const, hostId: 'h1', sessionId: 's1' }
  store.connectAgent('h1', 's1', sink)
  const snapshot = {
    ...ref,
    type: 'agent.snapshot' as const,
    items: [item('b', 1, 'now')],
    working: false,
    older: { epoch: 'e', sequence: 20 },
  }
  fake.emit(snapshot)
  const load = views.at(-1)!.history!.load
  load()
  load()
  const calls = fake.sent.filter((m) => m.type === 'agent.older')
  expect(calls).toHaveLength(1)
  fake.emit({ ...ref, type: 'agent.items', items: [item('b', 2, 'new')], removed: ['x'] })
  fake.emit({
    ...ref,
    type: 'agent.olderPage',
    reqId: calls[0]!.reqId,
    items: [item('a', 1, 'old'), item('x', 1, 'gone'), item('b', 1, 'stale')],
  })
  await flush()
  expect(views.at(-1)!.items.map((i) => i.text)).toEqual(['old', 'new'])
  expect(views.at(-1)!.history).toBeUndefined()
  fake.emit(snapshot)
  views.at(-1)!.history!.load()
  const req = fake.sent.filter((m) => m.type === 'agent.older').at(-1)!
  fake.emit({ ...snapshot, items: [item('c', 1, 'reset')] })
  fake.emit({ ...ref, type: 'agent.olderPage', reqId: req.reqId, items: [item('a', 1, 'old')] })
  await flush()
  expect(views.at(-1)!.items.map((i) => i.text)).toEqual(['reset'])
})

test('the command list accepts only the response for the requested session', async () => {
  const { fake, store } = await setup()
  const result = store.agentCommands('h1', 's1')
  const message = fake.sent.at(-1)!
  if (message.type !== 'agent.commands') throw new Error('No command request.')
  fake.emit({ ...message, type: 'agent.commandsResult', sessionId: 's2', catalog: { commands: [], pending: false } })
  await expect(result).rejects.toThrow('다른 세션')
})

test.each([{ worktreeId: 'w2' }, { hostId: 'h2' }, { agent: 'claude' as const }])(
  'drops skill list responses for another target %o',
  async (change) => {
    const { fake, store } = await setup()
    const result = store.workspaceSkills('h1', 'w1', 'codex')
    const message = fake.sent.at(-1)!
    if (message.type !== 'agent.skills') throw new Error('No skill request.')
    fake.emit({ ...message, ...change, type: 'agent.skillsResult', catalog: { commands: [], pending: false } })
    await expect(result).rejects.toThrow('다른 워크트리')
  },
)
