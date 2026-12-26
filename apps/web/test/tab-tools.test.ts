import { expect, test } from 'vitest'
import type { ServerMessage, TreeRepo } from '@pitter/protocol'
import { createPitterStore, type Pane, type TerminalTab } from '../src/api/store.js'
import { cwdFromUri } from '../src/terminal/terminal-paths.js'
import { connectedHost, fakeClient } from './fake-client.js'

const tree = (...ids: string[]): TreeRepo[] => [
  {
    id: 'r',
    name: 'krill',
    worktrees: [
      { id: 'wt', branch: 'main', isMain: true, displayName: 'main', terminals: ids.map((id) => ({ id, title: id })) },
    ],
  },
]
const flush = () => new Promise((r) => setTimeout(r, 0))

async function setup(...ids: string[]) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: tree(...ids) } })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  const opens = () => fake.sent.filter((m) => m.type === 'terminal.open')
  /** Answers a new terminal request. */
  const answer = async (terminalId: string) => {
    await flush()
    const reqId = opens().at(-1)!.reqId
    fake.emit({ v: 1, type: 'terminal.opened', reqId, hostId: 'h1', terminalId } as ServerMessage)
  }
  const open = (id: string) => {
    store.attachTerminal('h1', id, id, 'wt')
    return store.get().activeTabId!
  }
  const panes = () =>
    store.get().tabs.map((t) => (t.kind === 'terminal' ? t.panes.map((p) => p.terminalId).join('+') : t.kind))
  return { fake, store, opens, answer, open, panes }
}
const pane = (terminalId: string): Pane => ({ hostId: 'h1', terminalId, title: '', worktreeId: 'wt' })

test('a closed tab returns to its place and reattaches to the live terminal', async () => {
  const { store, open, panes, opens } = await setup('a', 'b', 'c')
  const [first] = [open('a'), open('b'), open('c')]
  store.closeTab(first)
  expect(panes()).toEqual(['b', 'c'])
  expect(await store.reopenTab()).toBe(true)
  expect(panes()).toEqual(['a', 'b', 'c'])
  expect(store.get().activeTabId).toBe(first)
  expect(opens()).toHaveLength(0)
  expect(await store.reopenTab()).toBe(false)
})

test('an ended terminal reopens in its last folder and is not reattached even if it is still listed', async () => {
  const { store, open, panes, opens, answer } = await setup('a')
  open('a')
  store.setCwd(pane('a'), '/p/krill/packages')
  store.closeTerminal(pane('a'))
  const done = store.reopenTab()
  await answer('new')
  expect(await done).toBe(true)
  expect(opens()).toMatchObject([{ worktreeId: 'wt', cwd: '/p/krill/packages' }])
  expect(panes()).toEqual(['new'])
})

test('restores a split tab with its layout, leaving out panes since opened in another tab', async () => {
  const { store, open, panes, answer } = await setup('a', 'b')
  const id = open('a')
  const split = store.splitPane(id, 'down')
  await answer('b')
  await split
  store.closeTab(id)
  await store.reopenTab()
  expect(panes()).toEqual(['a+b'])
  expect((store.get().tabs[0] as TerminalTab).layout).toMatchObject({ direction: 'down', first: 'a', second: 'b' })
  store.closeTab(id)
  open('a')
  await store.reopenTab()
  expect(panes()).toEqual(['b', 'a'])
  expect((store.get().tabs.find((t) => t.id === id) as TerminalTab).sizes).toEqual([1])
})

test('skips tabs of missing worktrees and restores the one closed before them', async () => {
  const { store, open, panes } = await setup('a', 'b')
  store.closeTab(open('a'))
  store.attachTerminal('h1', 'gone', 'gone', 'wt-gone')
  store.closeTab(store.get().activeTabId!)
  expect(await store.reopenTab()).toBe(true)
  expect(panes()).toEqual(['a'])
})

test('a split pane opens in the current folder of the pane being viewed', async () => {
  const { store, open, opens, answer } = await setup('a')
  const id = open('a')
  store.setCwd(pane('a'), '/p/krill/apps')
  const split = store.splitPane(id, 'right')
  await answer('b')
  await split
  expect(opens()).toMatchObject([{ cwd: '/p/krill/apps' }])
})

test('lists recently viewed tabs starting with the current one', async () => {
  const { store, open } = await setup('a', 'b', 'c')
  const [a, b, c] = [open('a'), open('b'), open('c')]
  store.activate(a)
  expect(store.recentTabs().map((t) => t.id)).toEqual([a, c, b])
})

test('marks only bells from tabs not being viewed, and clears the mark on viewing', async () => {
  const { store, open } = await setup('a', 'b')
  const [a, b] = [open('a'), open('b')]
  store.ring(pane('a'))
  expect(store.get().bells).toEqual({ [a]: true })
  store.activate(a)
  expect(store.get().bells).toEqual({})
  store.activate(b)
})

test('asks when a program is running and ends an idle shell at once', async () => {
  const { fake, store, open, panes } = await setup('a', 'b')
  open('a')
  open('b')
  const closes = () => fake.sent.filter((m) => m.type === 'terminal.close').length
  fake.running = { state: 'running', program: 'node' }
  await store.endTerminal(pane('a'))
  expect(store.get().ending).toMatchObject({ program: 'node', pane: { terminalId: 'a' } })
  store.answerEnding(false)
  expect([closes(), panes()]).toEqual([0, ['a', 'b']])
  // Unknown does not mean none.
  fake.running = { state: 'unknown' }
  await store.endTerminal(pane('a'))
  store.answerEnding(true)
  expect([closes(), panes()]).toEqual([1, ['b']])
  fake.running = { state: 'idle' }
  await store.endTerminal(pane('b'))
  expect(store.get().ending).toBeUndefined()
  expect(closes()).toBe(2)
})

test('reads the folder reported by the shell', () => {
  expect(cwdFromUri('file://mac.local/p/%ED%95%9C%EA%B8%80%20a')).toBe('/p/한글 a')
  expect(cwdFromUri('file:///C:/p/krill')).toBe('C:\\p\\krill')
  expect(cwdFromUri('https://example.com/p')).toBeUndefined()
  expect(cwdFromUri('file:///p/%zz')).toBeUndefined()
})
