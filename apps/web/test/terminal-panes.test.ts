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

test('칸을 다른 칸 옆으로 옮기면 배치만 바뀌고 칸의 차례는 그대로다', async () => {
  const { fake, store, tab, id } = await setup()
  await store.splitPane(id, 'right')
  await store.splitPane(id, 'down')
  const ids = () => tab().panes.map((p) => p.terminalId)
  const at = (x: string) => tab().panes.find((p) => p.terminalId === x)!
  expect(ids()).toEqual(['a', 'b', 'c'])
  store.movePane(id, at('c'), at('a'), 'left')
  expect(ids()).toEqual(['a', 'b', 'c'])
  expect(tab().layout).toMatchObject({
    direction: 'right',
    first: { direction: 'right', first: 'c', second: 'a' },
    second: 'b',
  })
  expect(tab().sizes).toEqual([0.25, 0.5, 0.25])
  expect(tab().shown).toBe('h1\u0000c')
  // 이미 그 자리에 있으면 비율도 그대로 둔다.
  const before = tab()
  store.movePane(id, at('c'), at('a'), 'left')
  store.movePane(id, at('a'), at('c'), 'right')
  store.movePane(id, at('a'), at('a'), 'top')
  expect(tab()).toBe(before)
  expect(fake.sent.some((m) => m.type === 'terminal.close')).toBe(false)
})

test('칸을 탭 줄에 놓으면 그 자리에 새 탭이 되고 터미널은 살아 있다', async () => {
  const { fake, store, tab, id } = await setup()
  await store.splitPane(id, 'right')
  store.detachPane(id, tab().panes[1]!, { tabId: id, after: false })
  const tabs = () => store.get().tabs.map((t) => (t.kind === 'terminal' ? t.panes.map((p) => p.terminalId) : []))
  expect(tabs()).toEqual([['b'], ['a']])
  expect(store.get().activeTabId).toBe(store.get().tabs[0]!.id)
  // 칸이 하나뿐이면 뗄 것이 없다.
  store.detachPane(id, (store.get().tabs[1] as TerminalTab).panes[0]!, undefined)
  expect(tabs()).toEqual([['b'], ['a']])
  expect(fake.sent.some((m) => m.type === 'terminal.close')).toBe(false)
})
