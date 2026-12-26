import type { ClientMessage } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { createPitterStore, type Pane, type TerminalTab } from '../src/api/store.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))
const pane: Pane = { hostId: 'h1', terminalId: 'term-1', title: 'zsh' }

function sinkLog() {
  const log: string[] = []
  return {
    log,
    sink: {
      reset: () => log.push('reset'),
      write: (d: string) => log.push(`write:${d}`),
      ended: (r: string) => log.push(`ended:${r}`),
    },
  }
}

const types = (sent: ClientMessage[]) => sent.map((m) => m.type)

async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  store.attachTerminal(pane.hostId, pane.terminalId, pane.title)
  const { log, sink } = sinkLog()
  const session = store.connectPane(pane, { cols: 80, rows: 24 }, sink)
  return { fake, store, log, session }
}

test('attach replays snapshot then data', async () => {
  const { fake, log } = await setup()
  expect(fake.sent.at(-1)).toMatchObject({ type: 'terminal.attach', hostId: 'h1', terminalId: 'term-1', cols: 80 })
  fake.emit({
    v: 1,
    type: 'terminal.snapshot',
    hostId: 'h1',
    terminalId: 'term-1',
    serialized: 'S',
    cols: 80,
    rows: 24,
  })
  fake.emit({ v: 1, type: 'terminal.data', hostId: 'h1', terminalId: 'term-1', data: 'D' })
  fake.emit({ v: 1, type: 'terminal.data', hostId: 'h1', terminalId: 'other', data: 'X' })
  expect(log).toEqual(['reset', 'write:S', 'write:D'])
})

test('reattaches tab after host reconnect', async () => {
  const { fake, log } = await setup()
  fake.sent.length = 0
  fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost({ state: 'disconnected', reason: 'x', retryAt: 1 })] })
  expect(types(fake.sent)).toEqual([])
  fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  expect(types(fake.sent)).toEqual(['terminal.attach'])
  expect(log).toContain('reset')
})

test('resubscribes after slow-client end', async () => {
  const { fake, log } = await setup()
  fake.sent.length = 0
  fake.emit({ v: 1, type: 'terminal.ended', hostId: 'h1', terminalId: 'term-1', reason: 'slow-client' })
  expect(types(fake.sent)).toEqual(['terminal.attach'])
  expect(log).not.toContain('ended:slow-client')
})

test('other ends are shown, not reattached', async () => {
  const { fake, log } = await setup()
  fake.sent.length = 0
  fake.emit({ v: 1, type: 'terminal.ended', hostId: 'h1', terminalId: 'term-1', reason: 'end' })
  expect(types(fake.sent)).toEqual([])
  expect(log).toContain('ended:end')
})

test('closing tab sends detach not close', async () => {
  const { fake, store } = await setup()
  fake.sent.length = 0
  store.closeTab(store.get().tabs[0]!.id)
  expect(types(fake.sent)).toEqual(['terminal.detach'])
})

test('input and resize go to the pane terminal', async () => {
  const { fake, session } = await setup()
  fake.sent.length = 0
  session.input('ls\r')
  session.resize(100, 30)
  session.resize(100, 30)
  expect(fake.sent).toEqual([
    { v: 1, type: 'terminal.input', hostId: 'h1', terminalId: 'term-1', data: 'ls\r' },
    { v: 1, type: 'terminal.resize', hostId: 'h1', terminalId: 'term-1', cols: 100, rows: 30 },
  ])
})

test('pane titles follow the terminal title from the tree', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.attachTerminal('h1', 'term-1', 'zsh · krill')
  store.start()
  await flush()
  fake.state.trees.h1 = [
    {
      ...sampleTree[0]!,
      worktrees: [{ ...sampleTree[0]!.worktrees[0]!, terminals: [{ id: 'term-1', title: 'vim' }] }],
    },
  ]
  await store.refreshTree('h1')
  expect((store.get().tabs[0] as TerminalTab).panes[0]!.title).toBe('vim')
})

test('reattaches open panes after websocket reconnect', async () => {
  const { fake, log } = await setup()
  fake.sent.length = 0
  log.length = 0
  fake.reconnect()
  expect(types(fake.sent)).toEqual(['terminal.attach'])
  expect(log).toEqual(['reset'])
})

test('reattaches with backoff when the stream closes but the host stays connected', async () => {
  const { fake, log, session } = await setup()
  vi.useFakeTimers()
  try {
    fake.sent.length = 0
    fake.emit({ v: 1, type: 'terminal.ended', hostId: 'h1', terminalId: 'term-1', reason: 'closed 1006' })
    expect(log).toContain('ended:closed 1006')
    expect(types(fake.sent)).toEqual([])
    vi.advanceTimersByTime(1000)
    expect(types(fake.sent)).toEqual(['terminal.attach'])
    // Waits longer after the second disconnect.
    fake.emit({ v: 1, type: 'terminal.ended', hostId: 'h1', terminalId: 'term-1', reason: 'closed 1006' })
    vi.advanceTimersByTime(1000)
    expect(types(fake.sent)).toEqual(['terminal.attach'])
    vi.advanceTimersByTime(1000)
    expect(types(fake.sent)).toEqual(['terminal.attach', 'terminal.attach'])
    // A closed pane does not reconnect.
    fake.emit({ v: 1, type: 'terminal.ended', hostId: 'h1', terminalId: 'term-1', reason: 'closed 1006' })
    session.dispose()
    vi.advanceTimersByTime(60_000)
    expect(types(fake.sent).filter((t) => t === 'terminal.attach')).toHaveLength(2)
  } finally {
    vi.useRealTimers()
  }
})
