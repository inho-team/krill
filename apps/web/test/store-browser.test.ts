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
  title: `Site ${n}`,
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

test('the server page list becomes tabs, and tabs for missing pages close', () => {
  const { push, view } = rig()
  push(page(1), page(2, { title: '' }))
  expect(view()).toEqual({ tabs: ['me-p1:Site 1', 'me-p2:site2.example'], active: 'browser-me-p2' })
  push(page(1, { title: 'Changed' }))
  expect(view()).toEqual({ tabs: ['me-p1:Changed'], active: 'browser-me-p1' })
  push()
  expect(view()).toEqual({ tabs: [], active: undefined })
})

test('the current tab stays put when a new page appears', () => {
  const { store, push, view } = rig()
  store.attachTerminal('h1', 'term-1', 'zsh')
  const before = store.get().activeTabId
  push(page(1))
  expect(view()).toEqual({ tabs: ['terminal', 'me-p1:Site 1'], active: before })
})

test('opening a new tab goes to it, whether the list arrives before or after', async () => {
  const { fake, store, push, view } = rig()
  store.attachTerminal('h1', 'term-1', 'zsh')
  await store.openBrowser()
  expect(fake.browserCalls).toEqual(['open about:blank'])
  expect(view().active).toBe('browser-me-p1')
  push(page(1, { url: 'about:blank', title: '' }))
  expect(view()).toEqual({ tabs: ['terminal', 'me-p1:'], active: 'browser-me-p1' })
})

test('a window opened by the current tab comes forward, one opened in the background does not, and closing returns to the opener', () => {
  const { push, view } = rig()
  push(page(1))
  push(page(1), page(2, { openerId: 'me-p1', background: true }))
  expect(view().active).toBe('browser-me-p1')
  push(page(1), page(2), page(3, { openerId: 'me-p1' }))
  expect(view().active).toBe('browser-me-p3')
  push(page(1), page(2))
  expect(view().active).toBe('browser-me-p1')
})

test('a closed tab is not revived by a late list', () => {
  const { fake, store, push, view } = rig()
  push(page(1), page(2))
  store.closeTab('browser-me-p1')
  expect(fake.browserCalls).toEqual(['close me-p1'])
  push(page(1, { title: 'Late' }), page(2))
  expect(view().tabs).toEqual(['me-p2:Site 2'])
  push(page(2))
  expect(store.get().notices).toEqual([])
})

test('does not create my tabs outside the desktop app', () => {
  removeBridge()
  const { push, view } = rig()
  push(page(1))
  expect(view().tabs).toEqual([])
})
test('opens a link on the right, stays on the original terminal, and removes the split when the page closes', async () => {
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
  // The next link opens in the same pane.
  push(page(1), page(2))
  store.openBeside('browser-me-p2', source!, false)
  expect(view().active).toBe('browser-me-p2')
  expect(store.get().groups.of['browser-me-p2']).toBe(groups.of['browser-me-p1'])
  push()
  expect(store.get().groups.layout).toBe(groups.of[source!])
})
