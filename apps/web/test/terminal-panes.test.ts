import { expect, test, vi } from 'vitest'
import { createPitterStore, type TerminalTab } from '../src/api/store.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await new Promise((r) => setTimeout(r, 0))
  const worktreeId = sampleTree[0]!.worktrees[0]!.id
  store.attachTerminal('h1', 'a', 'zsh', worktreeId)
  const made = ['b', 'c', 'd']
  vi.spyOn(store, 'createTerminal').mockImplementation(async () => made.shift()!)
  const tab = () => store.get().tabs[0] as TerminalTab
  return { fake, store, tab, id: tab().id }
}

test('끝난 터미널은 같은 자리에서 다시 시작한다', async () => {
  const { store, tab, id } = await setup()
  await store.splitPane(id, 'right')
  await store.restartPane(tab().panes[0]!)
  expect(tab().panes.map((p) => p.terminalId)).toEqual(['c', 'b'])
  expect(tab().layout).toMatchObject({ first: 'c', second: 'b' })
  expect(tab().shown).toBe('h1\u0000c')
})

test('한 칸만 화면에서 빼면 터미널은 끝내지 않는다', async () => {
  const { fake, store, tab, id } = await setup()
  await store.splitPane(id, 'right')
  store.leavePane(id, { hostId: 'h1', terminalId: 'a' })
  expect(tab().panes.map((p) => p.terminalId)).toEqual(['b'])
  expect(tab().sizes).toEqual([1])
  expect(fake.sent.some((m) => m.type === 'terminal.close')).toBe(false)
})

test('칸을 탭 줄에 놓으면 그 자리에 새 탭이 되고, 고정한 탭보다 앞서지 않으며, 터미널은 살아 있다', async () => {
  const { fake, store, tab, id } = await setup()
  await store.splitPane(id, 'right')
  await store.splitPane(id, 'down')
  const tabs = () => store.get().tabs.map((t) => (t.kind === 'terminal' ? t.panes.map((p) => p.terminalId) : []))
  const drop = { id, side: 'before', width: 800, height: 600 } as const
  // 끄는 동안 물어볼 때는 바꾸지 않는다.
  expect(store.dropPane(tab(), 'c', drop, false)).toBe(true)
  expect(tabs()).toEqual([['a', 'b', 'c']])
  expect(store.dropPane(tab(), 'c', drop, true)).toBe(true)
  expect(tabs()).toEqual([['c'], ['a', 'b']])
  expect(store.get().activeTabId).toBe(tab().id)
  store.pinTab(id, true)
  store.activate(id)
  expect(store.dropPane(tab(), 'b', drop, true)).toBe(true)
  expect(tabs()).toEqual([['a'], ['b'], ['c']])
  // 칸이 하나뿐이면 뗄 것이 없다.
  store.activate(id)
  expect(store.dropPane(tab(), 'a', drop, false)).toBe(false)
  expect(fake.sent.some((m) => m.type === 'terminal.close')).toBe(false)
})
