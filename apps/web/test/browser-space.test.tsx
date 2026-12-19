import type { BrowserPage, BrowserSpaceView } from '@krill/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createKrillStore } from '../src/api/store.js'
import { reloadActive } from '../src/browser/BrowserPane.js'
import { SpacePane } from '../src/browser/SpacePane.js'
import { I18nProvider } from '../src/i18n/index.js'
import { installBridge, removeBridge } from './browser-bridge.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

let bridge: string[]
beforeEach(() => {
  bridge = installBridge()
  vi.useFakeTimers()
})
afterEach(() => {
  removeBridge()
  vi.useRealTimers()
})
const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

const page = (n: number, over: Partial<BrowserPage> = {}): BrowserPage => ({
  id: `sp_a-1-p${n}`,
  url: `https://site${n}.example/a`,
  title: `페이지 ${n}`,
  loading: false,
  canGoBack: false,
  ...over,
})
const space = (over: Partial<BrowserSpaceView> = {}): BrowserSpaceView => ({
  id: 'sp_a-1',
  name: '요금제 조사',
  state: 'agent',
  running: true,
  pages: [page(1)],
  ...over,
})

async function rig(first: BrowserSpaceView[] = [space()]) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createKrillStore(fake.client)
  render(
    <I18nProvider lang="ko">
      <App
        store={store}
        version="0"
        renderTab={(tab, active) =>
          tab.kind === 'space' ? <SpacePane store={store} tab={tab} active={active} /> : null
        }
      />
    </I18nProvider>,
  )
  await wait()
  const push = (...spaces: BrowserSpaceView[]) =>
    act(() => fake.emit({ v: 1, type: 'browser.changed', available: true, pages: [], spaces }))
  push(...first)
  const open = async () => {
    fireEvent.click(screen.getByRole('tab', { name: /^에이전트/ }))
    fireEvent.click(within(screen.getByRole('group', { name: '브라우저 공간' })).getByText('요금제 조사'))
    await wait()
  }
  return { fake, store, push, open }
}

test('공간이 생겨도 화면은 그대로고, 목록에서 누르면 탭으로 연다', async () => {
  const { store, push, open } = await rig()
  expect(store.get().tabs).toEqual([])
  await open()
  expect(store.get().tabs).toEqual([{ id: 'space-sp_a-1', kind: 'space', spaceId: 'sp_a-1', title: '요금제 조사' }])
  // 다시 눌러도 하나다.
  await open()
  expect(store.get().tabs).toHaveLength(1)
  // 공간이 끝나면 탭도 닫힌다.
  push()
  expect(store.get().tabs).toEqual([])
  expect(screen.queryByRole('group', { name: '브라우저 공간' })).toBeNull()
})

test('탭을 닫아도 공간은 남고, 공간 끝내기만 공간을 끝낸다', async () => {
  const { fake, store, open } = await rig()
  await open()
  act(() => store.closeTab('space-sp_a-1'))
  expect(fake.browserCalls).toEqual([])
  expect(store.get().browserSpaces).toHaveLength(1)
  await open()
  fireEvent.click(screen.getByRole('button', { name: '공간 끝내기' }))
  await wait()
  expect(fake.browserCalls).toEqual(['finish sp_a-1'])
})

test('누가 조작하는지와 주소를 보이고, 주소는 고칠 수 없다', async () => {
  const { push, open } = await rig()
  await open()
  const pane = screen.getByRole('region', { name: '요금제 조사' })
  expect(within(pane).getByText('에이전트 조작 중')).toBeTruthy()
  expect(within(pane).getByText('https://site1.example/a')).toBeTruthy()
  expect(within(pane).queryByRole('textbox')).toBeNull()
  push(space({ who: '서하' }))
  expect(within(pane).getByText('서하 조작 중')).toBeTruthy()
  push(space({ running: false }))
  expect(within(pane).queryByText(/조작 중/)).toBeNull()
})

test('보는 동안에만 0.5초마다 화면을 새로 찍고, 누른 자리를 표시한다', async () => {
  const { store, push, open } = await rig()
  await open()
  expect(bridge).toEqual(['capture sp_a-1-p1'])
  await wait(500)
  expect(bridge).toHaveLength(2)
  const img = screen.getByRole('img', { name: '페이지 1' }) as HTMLImageElement
  expect(img.src).toMatch(/^data:image/)
  push(space({ last: { at: 1, do: 'click', pageId: 'sp_a-1-p1', point: { x: 640, y: 200 } } }))
  const dot = document.querySelector<HTMLElement>('[data-point]')!
  expect([dot.style.left, dot.style.top]).toEqual(['50%', '25%'])
  // 다른 페이지에서 한 동작은 표시하지 않는다.
  push(space({ last: { at: 1, do: 'click', pageId: 'sp_a-1-p9', point: { x: 640, y: 200 } } }))
  expect(document.querySelector('[data-point]')).toBeNull()
  act(() => store.closeTab('space-sp_a-1'))
  const seen = bridge.length
  await wait(2000)
  expect(bridge).toHaveLength(seen)
})

test('화면을 찍는 일이 답하지 않아도 다시 찍는다', async () => {
  const { open } = await rig()
  let calls = 0
  window.krill!.browser!.capture = () => {
    calls++
    return new Promise(() => {})
  }
  await open()
  await wait(4000)
  expect(calls).toBeGreaterThan(1)
})

test('에이전트가 쓰는 페이지를 따라가고, 고르면 그 페이지에 머문다', async () => {
  const pages = [page(1), page(2)]
  const { push, open } = await rig([space({ pages, last: { at: 1, do: 'click', pageId: 'sp_a-1-p2' } })])
  await open()
  const on = () => screen.getAllByRole('button', { pressed: true }).map((b) => b.textContent)
  expect(on()).toEqual(['페이지 2'])
  fireEvent.click(screen.getByRole('button', { name: '페이지 1' }))
  push(space({ pages, last: { at: 2, do: 'fill', pageId: 'sp_a-1-p2' } }))
  expect(on()).toEqual(['페이지 1'])
  // 고른 페이지가 닫히면 다시 따라간다.
  push(space({ pages: [page(2), page(3)], last: { at: 2, do: 'fill', pageId: 'sp_a-1-p2' } }))
  expect(on()).toEqual(['페이지 2'])
})

test('쉬는 페이지, 빈 공간, 중단된 공간은 그림 대신 이유를 보인다', async () => {
  const { push, open } = await rig([space({ running: false, pages: [page(1, { sleeping: true })] })])
  await open()
  expect(screen.getByText(/오래 쓰지 않아/)).toBeTruthy()
  push(space({ pages: [] }))
  expect(screen.getByText('아직 연 페이지가 없어요.')).toBeTruthy()
  push(space({ state: 'interrupted', running: false, pages: [] }))
  expect(screen.getByText(/krill을 끄면서 중단된 공간/)).toBeTruthy()
  expect(bridge).toEqual([])
  expect(screen.getByRole('button', { name: '공간 끝내기' })).toBeTruthy()
})

test('⌘R은 공간 탭을 보는 동안 krill 화면을 다시 읽지 않는다', async () => {
  const { store, open } = await rig()
  await open()
  const reload = vi.fn()
  reloadActive(store, reload)
  expect(reload).not.toHaveBeenCalled()
})
