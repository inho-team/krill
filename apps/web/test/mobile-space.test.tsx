import {
  encodeDeviceFrame,
  type BrowserPage,
  type BrowserPrompt,
  type BrowserScreenInput,
  type BrowserSpaceView,
} from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPitterStore, type SpaceTab } from '../src/api/store.js'
import { MobileSpacePane } from '../src/browser/MobileSpacePane.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, type FakeScreen } from './fake-client.js'

// An agent space viewed on a phone. There is no desktop bridge (window.pitter).
const size = { width: 360, height: 600 }
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {} } as never)
  vi.stubGlobal('createImageBitmap', async () => ({ width: 360, height: 600, close() {} }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, ...size } as DOMRect)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const page = (n: number, over: Partial<BrowserPage> = {}): BrowserPage => ({
  id: `sp_a-1-p${n}`,
  url: `https://site${n}.example/a`,
  title: `Page ${n}`,
  loading: false,
  canGoBack: true,
  ...over,
})
const space = (over: Partial<BrowserSpaceView> = {}): BrowserSpaceView => ({
  id: 'sp_a-1',
  name: 'Pricing research',
  who: 'Seoha',
  state: 'agent',
  running: true,
  pages: [page(1)],
  ...over,
})
const mine = (over: Partial<BrowserSpaceView> = {}) => space({ state: 'user', remote: true, running: false, ...over })

async function rig(first: BrowserSpaceView) {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const store = createPitterStore(fake.client)
  act(() => void store.start())
  const push = (...spaces: BrowserSpaceView[]) =>
    act(() => fake.emit({ v: 1, type: 'browser.changed', available: true, pages: [page(9, { id: 'me-p1' })], spaces }))
  push(first)
  act(() => store.openSpace('sp_a-1'))
  render(
    <I18nProvider lang="ko">
      <MobileSpacePane store={store} tab={store.get().tabs.at(-1) as SpaceTab} active />
    </I18nProvider>,
  )
  await wait()
  const ready = async (c: FakeScreen) => {
    act(() => c.handlers.opened())
    await act(async () => {
      c.handlers.frame(encodeDeviceFrame(1, 0, 0, 0, new Uint8Array([1])).buffer as ArrayBuffer)
      await vi.advanceTimersByTimeAsync(0)
    })
  }
  if (fake.screens[0]) await ready(fake.screens[0])
  return { fake, store, push, ready }
}
const canvas = () => screen.getByRole('img', { name: /Page/ })
const tap = () => {
  for (const type of ['pointerDown', 'pointerUp'] as const)
    fireEvent[type](canvas(), { pointerId: 1, button: 0, clientX: 180, clientY: 150 })
  fireEvent.click(canvas())
}
const inputs = (c: FakeScreen) => c.sent.filter((m) => m.type !== 'size')
const touch = (phase: 'begin' | 'end' | 'cancel'): BrowserScreenInput => ({ type: 'touch', phase, x: 0.5, y: 0.25 })

test('a phone receives only spaces and does not create my tabs', async () => {
  const { store } = await rig(space())
  expect(store.get().tabs.map((t) => t.kind)).toEqual(['space'])
  expect(store.get().browserPages).toEqual({})
  expect(screen.getByText('Seoha 조작 중')).toBeTruthy()
  expect(screen.getByText('https://site1.example/a')).toBeTruthy()
})

test('pressing while an agent operates only shows guidance', async () => {
  const { fake } = await rig(space())
  tap()
  expect(fake.screens[0]!.sent).toEqual([])
  expect(screen.getByRole('status').textContent).toMatch(/이어받기/)
  expect(screen.queryByRole('button', { name: '자판' })).toBeNull()
})

test('taking over sends the phone size and touches, and giving it back sends no more', async () => {
  const { fake, push } = await rig(space())
  fireEvent.click(screen.getByRole('button', { name: '이어받기' }))
  await wait()
  expect(fake.browserCalls).toEqual(['take sp_a-1 remote'])
  push(mine())
  const c = fake.screens[0]!
  expect(c.sent).toEqual([{ type: 'size', ...size }])
  tap()
  expect(inputs(c)).toEqual([touch('begin'), touch('end')])
  fireEvent.click(screen.getByRole('button', { name: 'Seoha에게 돌려주기' }))
  await wait()
  expect(fake.browserCalls.at(-1)).toBe('return sp_a-1')
  push(space())
  tap()
  expect(inputs(c)).toHaveLength(2)
  expect(fake.screens).toHaveLength(1)
})

test('while a Mac operates it, only views and offers Control here', async () => {
  const { fake } = await rig(space({ state: 'user', running: false }))
  expect(screen.getByText('다른 화면에서 조작 중')).toBeTruthy()
  tap()
  expect(inputs(fake.screens[0]!)).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: '여기서 조작' }))
  await wait()
  expect(fake.browserCalls).toEqual(['take sp_a-1 remote'])
})

test('types with the keyboard, pastes, goes back and reloads', async () => {
  const { fake } = await rig(mine())
  const c = fake.screens[0]!
  fireEvent.click(screen.getByRole('button', { name: '자판' }))
  expect(document.activeElement?.tagName).toBe('TEXTAREA')
  fireEvent.keyDown(document.activeElement!, { key: 'a' })
  vi.stubGlobal('navigator', { ...navigator, clipboard: { readText: async () => 'Pasted text' } })
  fireEvent.click(screen.getByRole('button', { name: '붙여넣기' }))
  await wait()
  expect(inputs(c)).toEqual([
    { type: 'text', text: 'a' },
    { type: 'text', text: 'Pasted text' },
  ])
  fireEvent.click(screen.getByRole('button', { name: '뒤로' }))
  fireEvent.click(screen.getByRole('button', { name: '새로고침' }))
  await wait()
  expect(fake.browserCalls).toEqual(['back sp_a-1-p1', 'reload sp_a-1-p1'])
})

test('when the clipboard cannot be read, suggests pasting from the keyboard', async () => {
  await rig(mine())
  vi.stubGlobal('navigator', { ...navigator, clipboard: undefined })
  fireEvent.click(screen.getByRole('button', { name: '붙여넣기' }))
  await wait()
  expect(screen.getByRole('status').textContent).toMatch(/자판/)
})

test('answers alerts, lists and dates', async () => {
  const { fake } = await rig(mine())
  const c = fake.screens[0]!
  const ask = (prompt: BrowserPrompt | null) => act(() => c.handlers.message({ type: 'prompt', prompt }))
  const sheet = () => within(screen.getByRole('dialog'))
  ask({ id: 'q1', kind: 'dialog', dialog: 'confirm', message: 'Log in?' })
  expect(sheet().getByText('Log in?')).toBeTruthy()
  fireEvent.click(sheet().getByRole('button', { name: '확인' }))
  ask({
    id: 'q2',
    kind: 'select',
    multiple: false,
    options: [{ label: 'Seoul', selected: true }, { label: 'Jeju', disabled: true }, { label: 'Busan' }],
  })
  expect((sheet().getByRole('option', { name: 'Jeju' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(sheet().getByRole('option', { name: 'Busan' }))
  ask({ id: 'q3', kind: 'input', input: 'date', value: '2001-01-01', max: '2020-01-01' })
  const date = sheet().getByLabelText('날짜') as HTMLInputElement
  expect([date.type, date.value, date.max]).toEqual(['date', '2001-01-01', '2020-01-01'])
  fireEvent.change(date, { target: { value: '2001-02-03' } })
  fireEvent.click(sheet().getByRole('button', { name: '확인' }))
  ask({ id: 'q4', kind: 'dialog', dialog: 'confirm', message: 'Delete it?' })
  fireEvent.click(sheet().getByRole('button', { name: '취소' }))
  expect(inputs(c)).toEqual([
    { type: 'answer', id: 'q1', value: true },
    { type: 'answer', id: 'q2', value: [2] },
    { type: 'answer', id: 'q3', value: '2001-02-03' },
    { type: 'answer', id: 'q4', value: false },
  ])
  ask(null)
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => c.handlers.message({ type: 'notice', code: 'file' }))
  expect(screen.getByRole('status').textContent).toMatch(/파일/)
})

test('after a drop, reattaches and reports the size; an unregistered device does not reattach', async () => {
  const { fake, ready } = await rig(mine())
  act(() => fake.screens[0]!.handlers.closed(1006))
  expect(screen.getByRole('status').textContent).toMatch(/다시 연결/)
  tap()
  expect(inputs(fake.screens[0]!)).toEqual([])
  await wait(1000)
  expect(fake.screens).toHaveLength(2)
  await ready(fake.screens[1]!)
  expect(screen.queryByRole('status')).toBeNull()
  expect(fake.screens[1]!.sent).toEqual([{ type: 'size', ...size }])
  act(() => fake.screens[1]!.handlers.closed(4401))
  await wait(60_000)
  expect(fake.screens).toHaveLength(2)
  expect(screen.getByRole('status').textContent).toMatch(/끊겼/)
})

test('turning the phone screen off and on reattaches right away', async () => {
  const { fake } = await rig(mine())
  const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  expect(fake.screens[0]!.closed).toBe(true)
  state.mockReturnValue('visible')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  expect(fake.screens).toHaveLength(2)
})

test('a new window comes to the front, and closing it returns', async () => {
  const { fake, push } = await rig(mine())
  push(mine({ pages: [page(1), page(2, { openerId: 'sp_a-1-p1' })] }))
  await wait()
  expect(fake.screens.at(-1)).toMatchObject({ pageId: 'sp_a-1-p2', closed: false })
  expect(fake.screens[0]!.closed).toBe(true)
  push(mine({ pages: [page(1)] }))
  await wait()
  expect(fake.screens.at(-1)).toMatchObject({ pageId: 'sp_a-1-p1', closed: false })
})

test('closing a new window opened from another page returns to that page', async () => {
  const last = { pageId: 'sp_a-1-p1' } as NonNullable<BrowserSpaceView['last']>
  const { fake, push } = await rig(mine({ last, pages: [page(1), page(2)] }))
  fireEvent.click(screen.getByRole('button', { name: 'Page 2' }))
  push(mine({ last, pages: [page(1), page(2), page(3, { openerId: 'sp_a-1-p2' })] }))
  await wait()
  expect(fake.screens.at(-1)).toMatchObject({ pageId: 'sp_a-1-p3', closed: false })
  push(mine({ last, pages: [page(1), page(2)] }))
  await wait()
  expect(fake.screens.at(-1)).toMatchObject({ pageId: 'sp_a-1-p2', closed: false })
})

test('the button stays when a new window arrives or a Mac takes over with the keyboard open', async () => {
  const { push } = await rig(mine())
  const typing = () => fireEvent.click(screen.getByRole('button', { name: '자판' }))
  typing()
  expect(screen.queryByRole('button', { name: 'Seoha에게 돌려주기' })).toBeNull()
  push(mine({ pages: [page(1), page(2, { openerId: 'sp_a-1-p1' })] }))
  await wait()
  expect(screen.getByRole('button', { name: 'Seoha에게 돌려주기' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '자판' }).getAttribute('aria-pressed')).toBe('false')
  push(mine())
  await wait()
  typing()
  push(space({ state: 'user', running: false }))
  await wait()
  expect(screen.getByRole('button', { name: '여기서 조작' })).toBeTruthy()
})

test('cancels the press when the system interrupts it', async () => {
  const { fake } = await rig(mine())
  const at = { pointerId: 1, button: 0, clientX: 180, clientY: 150 }
  fireEvent.pointerDown(canvas(), at)
  fireEvent.pointerCancel(canvas(), at)
  expect(inputs(fake.screens[0]!)).toEqual([touch('begin'), touch('cancel')])
})

test('takes over from the request card', async () => {
  const { fake } = await rig(
    space({ state: 'waiting', running: false, ask: { id: 'a1', kind: 'handoff', reason: 'Please log in' } }),
  )
  const card = within(screen.getByRole('group', { name: /Seoha의 부탁/ }))
  expect(card.getByText('Please log in')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '이어받기' }))
  await wait()
  expect(fake.browserCalls).toEqual(['take sp_a-1 remote'])
})

test('the app root subtracts the keyboard height, so the space pane does not subtract it again', async () => {
  const vv = Object.assign(new EventTarget(), { height: window.innerHeight - 300, offsetTop: 0, scale: 1 })
  vi.stubGlobal('visualViewport', vv)
  await rig(mine())
  fireEvent.click(screen.getByRole('button', { name: '자판' }))
  act(() => void vv.dispatchEvent(new Event('resize')))
  expect((document.querySelector('section') as HTMLElement).style.paddingBottom).toBe('16px')
})
