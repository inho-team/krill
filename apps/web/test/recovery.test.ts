import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'
function boot() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  let disconnect = () => {}
  fake.client.onDisconnect = (cb) => {
    disconnect = cb
    return () => {}
  }
  const store = createPitterStore(fake.client, localStorage)
  store.start()
  const publish = () =>
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ status: 'working' })],
      available: ['claude'],
    })
  return { store, fake, publish, disconnect: () => disconnect() }
}
test('restores only confirmed tabs, order, selection and active tab without storing content', async () => {
  localStorage.clear()
  const a = boot()
  a.publish()
  a.store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' })
  a.store.attachAgent('h1', 's1')
  a.store.attachTerminal('h1', 'term-1', 'private')
  a.store.attachAgent('h1', 'gone')
  a.store.activate(a.store.get().tabs[0]!.id)
  expect(JSON.stringify(localStorage)).not.toMatch(/private|Fix the build|Done\./)
  const b = boot()
  await vi.waitFor(() => expect(b.store.get().tabs).toHaveLength(1))
  b.publish()
  b.publish()
  const s = b.store.get()
  expect(s.tabs.map((t) => t.kind)).toEqual(['agent', 'terminal'])
  expect(s.activeTabId).toBe(s.tabs[0]?.id)
  expect(s.selectedWorktree?.worktreeId).toBe('wt-main')
  b.store.closeTab(s.tabs[0]!.id)
  const c = boot()
  c.publish()
  expect(c.store.get().tabs.some((t) => t.kind === 'agent')).toBe(false)
})
test('disconnect marks stale work unknown, blocks commands and reconnect refreshes tree', async () => {
  localStorage.clear()
  const { store, fake, publish, disconnect } = boot()
  publish()
  store.attachAgent('h1', 's1')
  await vi.waitFor(() => expect(fake.treeCalls.length).toBe(1))
  disconnect()
  expect(store.get().agents.h1?.[0]?.status).toBe('unknown')
  expect(store.sendAgent(store.get().activeTabId!, 'late')).toBe(false)
  fake.reconnect()
  publish()
  expect(fake.treeCalls.length).toBe(2)
  expect(store.get().agents.h1?.[0]?.status).toBe('working')
})
test('attach failure retries once and disposal cancels retries', async () => {
  const { store, fake } = boot()
  vi.useFakeTimers()
  try {
    const session = store.connectAgent('h1', 's1', { update: vi.fn(), ended: vi.fn() })
    const fail = () => {
      const m = fake.sent.at(-1)!
      if (m.type === 'agent.attach')
        fake.emit({ v: 1, type: 'error', reqId: m.reqId, code: 'bad_request', message: 'lost' })
    }
    fail()
    vi.advanceTimersByTime(1000)
    expect(fake.sent.filter((m) => m.type === 'agent.attach')).toHaveLength(2)
    fail()
    session.dispose()
    vi.advanceTimersByTime(5000)
    expect(fake.sent.filter((m) => m.type === 'agent.attach')).toHaveLength(2)
  } finally {
    vi.useRealTimers()
  }
})

test('keeps an offline host session unknown until its new snapshot', () => {
  localStorage.clear()
  const { store, fake, publish } = boot()
  publish()
  fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost({ state: 'disconnected' })] })
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', available: [], sessions: [] })
  fake.emit({ v: 1, type: 'computer.changed', asks: [], uses: [] })
  expect(store.get().agents.h1?.[0]?.status).toBe('unknown')
  fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  publish()
  expect(store.get().agents.h1?.[0]?.status).toBe('working')
})

test('drops terminal input during outages and resumes on the recovered stream', () => {
  localStorage.clear()
  const { fake, store, disconnect } = boot()
  const pane = store.connectPane(
    { hostId: 'h1', terminalId: 'term-1' },
    { cols: 80, rows: 24 },
    { reset: vi.fn(), write: vi.fn(), ended: vi.fn() },
  )
  disconnect()
  pane.input('offline')
  fake.reconnect()
  pane.input('live')
  expect(fake.sent.filter((m) => m.type === 'terminal.input').map((m) => m.data)).toEqual(['live'])
  pane.dispose()
})
