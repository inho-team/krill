import { expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))

test('활성 탭을 닫으면 마지막 탭이 활성이 된다', () => {
  const { client } = fakeClient()
  const store = createPitterStore(client)
  store.attachTerminal('h1', 't1', 'a')
  store.attachTerminal('h1', 't2', 'b')
  store.attachTerminal('h1', 't3', 'c')
  const [first] = store.get().tabs
  store.activate(first!.id)
  store.closeTab(first!.id)
  const s = store.get()
  expect(s.tabs.map((t) => (t.kind === 'terminal' ? t.panes[0]!.title : t.kind === 'file' ? t.path : t.title))).toEqual(
    ['b', 'c'],
  )
  expect(s.activeTabId).toBe(s.tabs.at(-1)!.id)
})

test('hosts.changed는 기기 목록을 바꾼다', async () => {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  await flush()
  expect(store.get().hosts).toEqual([connectedHost()])
})

test('tree.changed는 그 기기 트리만 다시 읽는다', async () => {
  const fake = fakeClient({
    hosts: [connectedHost(), connectedHost({ id: 'h2', name: 'Mac mini', isLocal: false })],
    trees: { h1: sampleTree, h2: [] },
  })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  fake.treeCalls.length = 0
  fake.emit({ v: 1, type: 'tree.changed', hostId: 'h2' })
  await flush()
  expect(fake.treeCalls).toEqual(['h2'])
})

test('이미 열린 터미널을 다시 붙이면 그 탭으로 간다', () => {
  const { client } = fakeClient()
  const store = createPitterStore(client)
  store.attachTerminal('h1', 't1', 'a')
  store.attachTerminal('h1', 't2', 'b')
  store.attachTerminal('h1', 't1', 'a')
  expect(store.get().tabs).toHaveLength(2)
  expect(store.get().activeTabId).toBe(store.get().tabs[0]!.id)
})

test('화면 전용 데몬만 연결되면 Orca가 연결될 때까지 트리를 요청하지 않는다', async () => {
  const host = connectedHost({ state: 'disconnected', daemon: { state: 'connected', terminals: false } })
  const fake = fakeClient({ hosts: [host] })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  fake.emit({ v: 1, type: 'tree.changed', hostId: host.id })
  await flush()
  expect(fake.treeCalls).toEqual([])
  fake.emit({ v: 1, type: 'hosts.changed', hosts: [{ ...host, state: 'connected' }] })
  await flush()
  expect(fake.treeCalls).toEqual([host.id])
})
