import { encodeDeviceFrame, type BrowserPage, type BrowserSpaceView } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { reloadActive } from '../src/browser/BrowserPane.js'
import { SpacePane } from '../src/browser/SpacePane.js'
import { I18nProvider } from '../src/i18n/index.js'
import { installBridge, removeBridge } from './browser-bridge.js'
import { connectedHost, fakeClient, sampleTree, type FakeScreen } from './fake-client.js'

let bridge: string[]
beforeEach(() => {
  bridge = installBridge()
  vi.useFakeTimers()
  drawImage.mockClear()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never)
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1280, height: 800, close() {} }))
})
afterEach(() => {
  removeBridge()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const drawImage = vi.fn()
/** Acts as if one image arrived. */
const draw = (c: FakeScreen) =>
  act(async () => {
    c.handlers.frame(encodeDeviceFrame(1, 0, 0, 0, new Uint8Array([1])).buffer as ArrayBuffer)
    await vi.advanceTimersByTimeAsync(0)
  })
const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

const page = (n: number, over: Partial<BrowserPage> = {}): BrowserPage => ({
  id: `sp_a-1-p${n}`,
  url: `https://site${n}.example/a`,
  title: `Page ${n}`,
  loading: false,
  canGoBack: false,
  ...over,
})
const space = (over: Partial<BrowserSpaceView> = {}): BrowserSpaceView => ({
  id: 'sp_a-1',
  name: 'Pricing research',
  state: 'agent',
  running: true,
  pages: [page(1)],
  ...over,
})

async function rig(first: BrowserSpaceView[] = [space()]) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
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
    fireEvent.click(screen.getByRole('button', { name: '채널' }))
    fireEvent.click(within(screen.getByRole('group', { name: '브라우저 공간' })).getByText('Pricing research'))
    await wait()
  }
  return { fake, store, push, open }
}

test('a new space leaves the screen as is, and pressing it in the list opens it as a tab', async () => {
  const { store, push, open } = await rig()
  expect(store.get().tabs).toEqual([])
  await open()
  expect(store.get().tabs).toEqual([
    { id: 'space-sp_a-1', kind: 'space', spaceId: 'sp_a-1', title: 'Pricing research' },
  ])
  // Pressing again still gives one.
  await open()
  expect(store.get().tabs).toHaveLength(1)
  // When the space ends, its tab closes too.
  push()
  expect(store.get().tabs).toEqual([])
  expect(screen.queryByRole('group', { name: '브라우저 공간' })).toBeNull()
})

test('closing the tab keeps the space, and only End space ends it', async () => {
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

test('shows who is operating and the address, which cannot be edited', async () => {
  const { push, open } = await rig()
  await open()
  const pane = screen.getByRole('region', { name: 'Pricing research' })
  expect(within(pane).getByText('에이전트 조작 중')).toBeTruthy()
  expect(within(pane).getByText('https://site1.example/a')).toBeTruthy()
  expect(within(pane).queryByRole('textbox')).toBeNull()
  push(space({ who: 'Seoha' }))
  expect(within(pane).getByText('Seoha 조작 중')).toBeTruthy()
  push(space({ running: false }))
  expect(within(pane).queryByText(/조작 중/)).toBeNull()
})

test('viewing draws from the screen stream and marks where it was pressed', async () => {
  const { fake, store, push, open } = await rig()
  await open()
  expect(fake.screens.map((c) => c.pageId)).toEqual(['sp_a-1-p1'])
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  await draw(fake.screens[0]!)
  expect(drawImage).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('img', { name: 'Page 1' })).toBeTruthy()
  push(space({ last: { at: 1, do: 'click', pageId: 'sp_a-1-p1', point: { x: 640, y: 200 } } }))
  const cursor = () => document.querySelector<HTMLElement>('.agent-cursor')?.style.transform
  await wait(2000)
  expect(cursor()).toContain('translate3d(320px, 100px, 0)')
  // Does not mark actions on another page.
  push(space({ last: { at: 1, do: 'click', pageId: 'sp_a-1-p9', point: { x: 0, y: 0 } } }))
  expect(cursor()).toContain('translate3d(320px, 100px, 0)')
  // Does not reattach when the space changes, and disconnects when viewing stops.
  expect(fake.screens).toHaveLength(1)
  expect(fake.screens[0]!.sent).toEqual([])
  // When the next press position arrives, answers after the cursor reaches it.
  act(() => fake.screens[0]!.handlers.message({ type: 'cursor', n: 3, x: 0.25, y: 0.5, press: true }))
  expect(fake.screens[0]!.sent).toEqual([])
  await wait(2000)
  expect(fake.screens[0]!.sent).toEqual([{ type: 'arrived', n: 3 }])
  expect(cursor()).toContain('translate3d(160px, 200px, 0)')
  act(() => store.closeTab('space-sp_a-1'))
  expect(fake.screens[0]!.closed).toBe(true)
  expect(bridge).toEqual([])
})

test('follows the page the agent uses, and stays on a page once chosen', async () => {
  const pages = [page(1), page(2)]
  const { push, open } = await rig([space({ pages, last: { at: 1, do: 'click', pageId: 'sp_a-1-p2' } })])
  await open()
  const on = () =>
    screen
      .getAllByRole('button', { pressed: true })
      // Leaves out the active button of the app rail.
      .filter((b) => !b.closest('nav'))
      .map((b) => b.textContent)
  expect(on()).toEqual(['Page 2'])
  fireEvent.click(screen.getByRole('button', { name: 'Page 1' }))
  push(space({ pages, last: { at: 2, do: 'fill', pageId: 'sp_a-1-p2' } }))
  expect(on()).toEqual(['Page 1'])
  // Follows again when the chosen page closes.
  push(space({ pages: [page(2), page(3)], last: { at: 2, do: 'fill', pageId: 'sp_a-1-p2' } }))
  expect(on()).toEqual(['Page 2'])
})

test('idle pages, empty spaces and interrupted spaces show the reason instead of an image', async () => {
  const { fake, push, open } = await rig([space({ running: false, pages: [page(1, { sleeping: true })] })])
  await open()
  expect(screen.getByText(/오래 쓰지 않아/)).toBeTruthy()
  push(space({ pages: [] }))
  expect(screen.getByText('아직 연 페이지가 없어요.')).toBeTruthy()
  push(space({ state: 'interrupted', running: false, pages: [] }))
  expect(screen.getByText(/Pitter를 끄면서 중단된 공간/)).toBeTruthy()
  expect(fake.screens).toEqual([])
  expect(screen.getByRole('button', { name: '공간 끝내기' })).toBeTruthy()
})

test('⌘R does not reload the Pitter screen while a space tab is viewed', async () => {
  const { store, open } = await rig()
  await open()
  const reload = vi.fn()
  reloadActive(store, reload)
  expect(reload).not.toHaveBeenCalled()
})

const pane = () => screen.getByRole('region', { name: 'Pricing research' })
const button = (name: string | RegExp) => within(pane()).getByRole('button', { name })
/** A space the user operates. Its size is 0 in jsdom, so it is set here. */
const mine = (over: Partial<BrowserSpaceView> = {}) =>
  space({ state: 'user', running: false, who: 'Seoha', pages: [page(1, { site: 'site1.example' })], ...over })
const stubArea = () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const r = { page: [10, 100, 600, 400], notices: [300, 450, 360, 60] }[this.dataset.rect ?? ''] ?? [0, 0, 0, 0]
    const [x, y, width, height] = r as [number, number, number, number]
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height } as DOMRect
  })
}

test('taking over places the page in the pane, and giving it back returns to view-only', async () => {
  stubArea()
  const { fake, push, open } = await rig([space({ who: 'Seoha' })])
  await open()
  fireEvent.click(button('가져오기'))
  await wait()
  expect(fake.browserCalls).toEqual(['take sp_a-1'])
  bridge.length = 0
  push(mine())
  await wait(1000)
  expect(within(pane()).getByText('내가 조작 중')).toBeTruthy()
  expect(bridge).toEqual(['place sp_a-1-p1 10,100 600x400'])
  fireEvent.click(button('Seoha에게 돌려주기'))
  await wait()
  expect(fake.browserCalls.at(-1)).toBe('return sp_a-1')
  push(space({ who: 'Seoha' }))
  await wait()
  expect(bridge).toContain('detach sp_a-1-p1')
  expect(fake.screens.at(-1)).toMatchObject({ pageId: 'sp_a-1-p1', closed: false })
})

test('while a phone operates it the Mac only views, and Control here takes it over', async () => {
  stubArea()
  const { fake, push, open } = await rig([mine({ remote: true })])
  await open()
  expect(within(pane()).getByText('다른 화면에서 조작 중')).toBeTruthy()
  expect(bridge).toEqual([])
  expect(fake.screens).toHaveLength(1)
  expect(within(pane()).queryByRole('button', { name: /돌려주기/ })).toBeNull()
  expect(within(pane()).queryByRole('textbox')).toBeNull()
  fireEvent.click(button('여기서 조작'))
  await wait()
  expect(fake.browserCalls).toEqual(['take sp_a-1'])
  push(mine())
  await wait()
  expect(bridge).toEqual(['place sp_a-1-p1 10,100 600x400'])
  expect(fake.screens[0]!.closed).toBe(true)
})

test('a taken-over space can navigate by address and reload', async () => {
  stubArea()
  const { fake, open } = await rig([mine()])
  await open()
  const address = within(pane()).getByRole('textbox', { name: '주소' }) as HTMLInputElement
  expect(address.value).toBe('https://site1.example/a')
  fireEvent.change(address, { target: { value: 'site2.example' } })
  fireEvent.submit(address)
  fireEvent.click(button('새로고침'))
  await wait()
  expect(fake.browserCalls).toEqual(['navigate sp_a-1-p1 site2.example', 'reload sp_a-1-p1'])
})

test('saving the login starts off, and saves that site only when turned on', async () => {
  stubArea()
  const { fake, push, open } = await rig([mine()])
  await open()
  const box = () => within(pane()).getByRole('checkbox', { name: /site1\.example 로그인/ }) as HTMLInputElement
  expect(box().checked).toBe(false)
  fireEvent.click(box())
  // The choice is not applied to other sites.
  push(mine({ pages: [page(1, { site: 'other.example' })] }))
  expect((within(pane()).getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
  // The first choice stays even after visiting another site to log in.
  push(mine())
  expect(box().checked).toBe(true)
  fireEvent.click(button('Seoha에게 돌려주기'))
  await wait()
  expect(fake.browserCalls).toEqual(['return sp_a-1 site1.example'])
})

test('moves to a new window opened in a taken-over space', async () => {
  stubArea()
  const { push, open } = await rig([mine()])
  await open()
  push(mine({ pages: [page(1), page(2, { openerId: 'sp_a-1-p1' })] }))
  await wait()
  expect(bridge.at(-1)).toBe('place sp_a-1-p2 10,100 600x400')
  push(mine({ pages: [page(1)] }))
  await wait()
  expect(bridge.at(-1)).toBe('place sp_a-1-p1 10,100 600x400')
})

test('pressing the page while view-only suggests taking over', async () => {
  const { fake, open } = await rig()
  await open()
  await draw(fake.screens[0]!)
  expect(within(pane()).queryByRole('status')).toBeNull()
  fireEvent.click(screen.getByRole('img', { name: 'Page 1' }))
  expect(within(pane()).getByRole('status').textContent).toMatch(/가져오기/)
  await wait(5000)
  expect(within(pane()).queryByRole('status')).toBeNull()
})

test('the login approval card shows what is allowed for whom, and answers only the request that was seen', async () => {
  const { fake, push, open } = await rig([
    space({
      state: 'waiting',
      running: false,
      who: 'Seoha',
      ticket: 'PIT-12',
      ask: { id: 'a1', kind: 'login', site: 'example.com' },
    }),
  ])
  await open()
  const card = screen.getByRole('group', { name: /example\.com 로그인/ })
  for (const text of [/Pricing research/, /Seoha/, /PIT-12/, /하위 주소/]) expect(card.textContent).toMatch(text)
  expect(within(card).queryByText(/항상/)).toBeNull()
  fireEvent.click(within(card).getByRole('button', { name: '이번만 허용' }))
  await wait()
  expect(fake.browserCalls).toEqual(['answer sp_a-1 a1 true'])
  push(space({ state: 'waiting', running: false, ask: { id: 'a2', kind: 'login', site: 'bank.example' } }))
  fireEvent.click(within(screen.getByRole('group', { name: /bank\.example/ })).getByRole('button', { name: '거절' }))
  await wait()
  expect(fake.browserCalls.at(-1)).toBe('answer sp_a-1 a2 false')
})

test('handed-over work shows its reason and can be taken over or refused', async () => {
  const { fake, open } = await rig([
    space({
      state: 'waiting',
      running: false,
      who: 'Seoha',
      ask: { id: 'a1', kind: 'handoff', reason: 'Enter the verification code' },
    }),
  ])
  await open()
  const card = screen.getByRole('group', { name: /Seoha.*부탁/ })
  expect(within(card).getByText('Enter the verification code')).toBeTruthy()
  fireEvent.click(within(card).getByRole('button', { name: '이어받기' }))
  await wait()
  expect(fake.browserCalls).toEqual(['take sp_a-1'])
})

test('a space that needs an answer comes first in the list', async () => {
  await rig([
    space({ id: 'sp_b-1', name: 'Docs' }),
    mine({ id: 'sp_c-1', name: 'Mine' }),
    space({ id: 'sp_d-1', name: 'Login', state: 'waiting', ask: { id: 'a', kind: 'handoff', reason: 'x' } }),
  ])
  fireEvent.click(screen.getByRole('button', { name: '채널' }))
  const rows = within(screen.getByRole('group', { name: '브라우저 공간' }))
    .getAllByRole('button')
    .map((b) => b.textContent)
  expect(rows[0]).toMatch(/Login.*답 필요/)
  expect(rows.slice(1).join()).toMatch(/Docs.*조작 중.*Mine.*내가 조작 중/)
})

test('a space left by an agent has nowhere to be given back to', async () => {
  stubArea()
  const { open } = await rig([mine({ kept: true })])
  await open()
  expect(within(pane()).queryByRole('button', { name: /돌려주기/ })).toBeNull()
  expect(button('공간 끝내기')).toBeTruthy()
})

test('when a notice overlaps the page, shrinks the page by that much', async () => {
  stubArea()
  const { store, open } = await rig([mine()])
  await open()
  expect(bridge.at(-1)).toBe('place sp_a-1-p1 10,100 600x400')
  act(() => store.notify(new Error('실패')))
  await wait()
  expect(bridge.at(-1)).toBe('place sp_a-1-p1 10,100 600x342')
})

test('the header count includes spaces that need an answer, and pressing it opens that space', async () => {
  const { store } = await rig([
    space(),
    space({ id: 'sp_d-1', name: 'Login', state: 'waiting', ask: { id: 'a', kind: 'handoff', reason: 'x' } }),
  ])
  fireEvent.click(screen.getByRole('button', { name: '확인 필요 1' }))
  await wait()
  expect(store.get().tabs).toMatchObject([{ kind: 'space', spaceId: 'sp_d-1' }])
})
