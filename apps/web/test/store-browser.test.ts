import type { BrowserPage } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { installBridge, removeBridge } from './browser-bridge.js'
import { fakeClient } from './fake-client.js'

beforeEach(() => void installBridge())
afterEach(removeBridge)

const page = (n: number, over: Partial<BrowserPage> = {}): BrowserPage => ({
  id: `me-p${n}`,
  url: `https://site${n}.example/a`,
  title: `사이트 ${n}`,
  loading: false,
  canGoBack: false,
  ...over,
})
function rig() {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.start()
  const push = (...pages: BrowserPage[]) =>
    fake.emit({ v: 1, type: 'browser.changed', available: true, spaces: [], pages })
  const view = () => ({
    tabs: store.get().tabs.map((t) => (t.kind === 'browser' ? `${t.pageId}:${t.title}` : t.kind)),
    active: store.get().activeTabId,
  })
  return { fake, store, push, view }
}

test('서버의 페이지 목록이 탭이 되고, 사라진 페이지의 탭은 닫힌다', () => {
  const { push, view } = rig()
  push(page(1), page(2, { title: '' }))
  expect(view()).toEqual({ tabs: ['me-p1:사이트 1', 'me-p2:site2.example'], active: 'browser-me-p2' })
  push(page(1, { title: '바뀜' }))
  expect(view()).toEqual({ tabs: ['me-p1:바뀜'], active: 'browser-me-p1' })
  push()
  expect(view()).toEqual({ tabs: [], active: undefined })
})

test('보던 탭은 새 페이지가 생겨도 그대로다', () => {
  const { store, push, view } = rig()
  store.attachTerminal('h1', 'term-1', 'zsh')
  const before = store.get().activeTabId
  push(page(1))
  expect(view()).toEqual({ tabs: ['terminal', 'me-p1:사이트 1'], active: before })
})

test('새 탭을 열면 그 탭으로 간다(목록이 먼저 오든 나중에 오든)', async () => {
  const { fake, store, push, view } = rig()
  store.attachTerminal('h1', 'term-1', 'zsh')
  await store.openBrowser()
  expect(fake.browserCalls).toEqual(['open about:blank'])
  expect(view().active).toBe('browser-me-p1')
  push(page(1, { url: 'about:blank', title: '' }))
  expect(view()).toEqual({ tabs: ['terminal', 'me-p1:'], active: 'browser-me-p1' })
})

test('보던 탭이 연 새 창은 앞으로 오고, 뒤에서 연 것은 그대로, 닫히면 연 탭으로 돌아간다', () => {
  const { push, view } = rig()
  push(page(1))
  push(page(1), page(2, { openerId: 'me-p1', background: true }))
  expect(view().active).toBe('browser-me-p1')
  push(page(1), page(2), page(3, { openerId: 'me-p1' }))
  expect(view().active).toBe('browser-me-p3')
  push(page(1), page(2))
  expect(view().active).toBe('browser-me-p1')
})

test('닫은 탭은 늦게 온 목록으로 되살아나지 않는다', () => {
  const { fake, store, push, view } = rig()
  push(page(1), page(2))
  store.closeTab('browser-me-p1')
  expect(fake.browserCalls).toEqual(['close me-p1'])
  push(page(1, { title: '늦음' }), page(2))
  expect(view().tabs).toEqual(['me-p2:사이트 2'])
  push(page(2))
  expect(store.get().notices).toEqual([])
})

test('데스크톱 앱이 아니면 내 탭을 만들지 않는다', () => {
  removeBridge()
  const { push, view } = rig()
  push(page(1))
  expect(view().tabs).toEqual([])
})
test('오른쪽에서 링크를 열고 원래 터미널에 머무르며 페이지를 닫으면 분할을 해제한다', async () => {
  const { store, push, view } = rig()
  store.attachTerminal('h1', 'term-1', 'zsh')
  const source = view().active
  await store.openBrowser('https://example.com/', { split: true, background: true })
  expect(view().active).toBe(source)
  const { groups } = store.get()
  expect(groups.layout).toMatchObject({
    direction: 'right',
    first: groups.of[source!],
    second: groups.of['browser-me-p1'],
  })
  expect(groups.shown[groups.of['browser-me-p1']!]).toBe('browser-me-p1')
  // 다음 링크도 같은 칸에 연다.
  push(page(1), page(2))
  store.openBeside('browser-me-p2', source!, false)
  expect(view().active).toBe('browser-me-p2')
  expect(store.get().groups.of['browser-me-p2']).toBe(groups.of['browser-me-p1'])
  push()
  expect(store.get().groups.layout).toBe(groups.of[source!])
})
