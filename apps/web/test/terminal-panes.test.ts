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
