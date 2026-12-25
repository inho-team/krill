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
  /** 새 터미널 요청에 답한다. */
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

test('닫은 탭은 있던 자리로 돌아오고, 살아 있는 터미널에 다시 붙는다', async () => {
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

test('끝낸 터미널은 마지막 폴더에서 새로 열고, 목록에 아직 남아 있어도 다시 붙지 않는다', async () => {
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

test('나눈 탭은 배치까지 되살리고, 그 사이 다른 탭에 연 칸은 뺀다', async () => {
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

test('없어진 워크트리의 탭은 건너뛰고 그 전에 닫은 것을 되살린다', async () => {
  const { store, open, panes } = await setup('a', 'b')
  store.closeTab(open('a'))
  store.attachTerminal('h1', 'gone', 'gone', 'wt-gone')
  store.closeTab(store.get().activeTabId!)
  expect(await store.reopenTab()).toBe(true)
  expect(panes()).toEqual(['a'])
})

test('나눈 칸은 보던 칸의 현재 폴더에서 연다', async () => {
  const { store, open, opens, answer } = await setup('a')
  const id = open('a')
  store.setCwd(pane('a'), '/p/krill/apps')
  const split = store.splitPane(id, 'right')
  await answer('b')
  await split
  expect(opens()).toMatchObject([{ cwd: '/p/krill/apps' }])
})

test('최근에 본 순서는 지금 탭부터 준다', async () => {
  const { store, open } = await setup('a', 'b', 'c')
  const [a, b, c] = [open('a'), open('b'), open('c')]
  store.activate(a)
  expect(store.recentTabs().map((t) => t.id)).toEqual([a, c, b])
})

test('보지 않는 탭에서 울린 벨만 표시하고, 보면 지운다', async () => {
  const { store, open } = await setup('a', 'b')
  const [a, b] = [open('a'), open('b')]
  store.ring(pane('a'))
  expect(store.get().bells).toEqual({ [a]: true })
  store.activate(a)
  expect(store.get().bells).toEqual({})
  store.activate(b)
})

test('도는 프로그램이 있으면 묻고, 쉬는 셸은 바로 끝낸다', async () => {
  const { fake, store, open, panes } = await setup('a', 'b')
  open('a')
  open('b')
  const closes = () => fake.sent.filter((m) => m.type === 'terminal.close').length
  fake.running = { state: 'running', program: 'node' }
  await store.endTerminal(pane('a'))
  expect(store.get().ending).toMatchObject({ program: 'node', pane: { terminalId: 'a' } })
  store.answerEnding(false)
  expect([closes(), panes()]).toEqual([0, ['a', 'b']])
  // 알아내지 못한 것은 없는 것이 아니다.
  fake.running = { state: 'unknown' }
  await store.endTerminal(pane('a'))
  store.answerEnding(true)
  expect([closes(), panes()]).toEqual([1, ['b']])
  fake.running = { state: 'idle' }
  await store.endTerminal(pane('b'))
  expect(store.get().ending).toBeUndefined()
  expect(closes()).toBe(2)
})

test('셸이 알린 폴더를 읽는다', () => {
  expect(cwdFromUri('file://mac.local/p/%ED%95%9C%EA%B8%80%20a')).toBe('/p/한글 a')
  expect(cwdFromUri('file:///C:/p/krill')).toBe('C:\\p\\krill')
  expect(cwdFromUri('https://example.com/p')).toBeUndefined()
  expect(cwdFromUri('file:///p/%zz')).toBeUndefined()
})
