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

// 폰에서 보는 에이전트 공간. 데스크톱 통로(window.pitter)가 없다.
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
  title: `페이지 ${n}`,
  loading: false,
  canGoBack: true,
  ...over,
})
const space = (over: Partial<BrowserSpaceView> = {}): BrowserSpaceView => ({
  id: 'sp_a-1',
  name: '요금제 조사',
  who: '서하',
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
const canvas = () => screen.getByRole('img', { name: /페이지/ })
const tap = () => {
  for (const type of ['pointerDown', 'pointerUp'] as const)
    fireEvent[type](canvas(), { pointerId: 1, button: 0, clientX: 180, clientY: 150 })
  fireEvent.click(canvas())
}
const inputs = (c: FakeScreen) => c.sent.filter((m) => m.type !== 'size')
const touch = (phase: 'begin' | 'end' | 'cancel'): BrowserScreenInput => ({ type: 'touch', phase, x: 0.5, y: 0.25 })

test('폰은 공간만 받고 내 탭은 만들지 않는다', async () => {
  const { store } = await rig(space())
  expect(store.get().tabs.map((t) => t.kind)).toEqual(['space'])
  expect(store.get().browserPages).toEqual({})
  expect(screen.getByText('서하 조작 중')).toBeTruthy()
  expect(screen.getByText('https://site1.example/a')).toBeTruthy()
})

test('에이전트가 조작할 때 누르면 안내만 한다', async () => {
  const { fake } = await rig(space())
  tap()
  expect(fake.screens[0]!.sent).toEqual([])
  expect(screen.getByRole('status').textContent).toMatch(/이어받기/)
  expect(screen.queryByRole('button', { name: '자판' })).toBeNull()
})

test('이어받으면 폰 크기와 터치를 보내고, 돌려주면 더 보내지 않는다', async () => {
  const { fake, push } = await rig(space())
  fireEvent.click(screen.getByRole('button', { name: '이어받기' }))
  await wait()
  expect(fake.browserCalls).toEqual(['take sp_a-1 remote'])
  push(mine())
  const c = fake.screens[0]!
  expect(c.sent).toEqual([{ type: 'size', ...size }])
  tap()
  expect(inputs(c)).toEqual([touch('begin'), touch('end')])
  fireEvent.click(screen.getByRole('button', { name: '서하에게 돌려주기' }))
  await wait()
  expect(fake.browserCalls.at(-1)).toBe('return sp_a-1')
  push(space())
  tap()
  expect(inputs(c)).toHaveLength(2)
  expect(fake.screens).toHaveLength(1)
})

test('맥에서 조작 중이면 보기만 하고 여기서 조작을 보인다', async () => {
  const { fake } = await rig(space({ state: 'user', running: false }))
  expect(screen.getByText('다른 화면에서 조작 중')).toBeTruthy()
  tap()
  expect(inputs(fake.screens[0]!)).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: '여기서 조작' }))
  await wait()
  expect(fake.browserCalls).toEqual(['take sp_a-1 remote'])
})

test('자판으로 적고, 붙여 넣고, 뒤로 가고 새로고침한다', async () => {
  const { fake } = await rig(mine())
  const c = fake.screens[0]!
  fireEvent.click(screen.getByRole('button', { name: '자판' }))
  expect(document.activeElement?.tagName).toBe('TEXTAREA')
  fireEvent.keyDown(document.activeElement!, { key: 'a' })
  vi.stubGlobal('navigator', { ...navigator, clipboard: { readText: async () => '붙인 글' } })
  fireEvent.click(screen.getByRole('button', { name: '붙여넣기' }))
  await wait()
  expect(inputs(c)).toEqual([
    { type: 'text', text: 'a' },
    { type: 'text', text: '붙인 글' },
  ])
  fireEvent.click(screen.getByRole('button', { name: '뒤로' }))
  fireEvent.click(screen.getByRole('button', { name: '새로고침' }))
  await wait()
  expect(fake.browserCalls).toEqual(['back sp_a-1-p1', 'reload sp_a-1-p1'])
})

test('클립보드를 읽지 못하면 자판의 붙여넣기를 안내한다', async () => {
  await rig(mine())
  vi.stubGlobal('navigator', { ...navigator, clipboard: undefined })
  fireEvent.click(screen.getByRole('button', { name: '붙여넣기' }))
  await wait()
  expect(screen.getByRole('status').textContent).toMatch(/자판/)
})

test('경고 창, 목록, 날짜에 답한다', async () => {
  const { fake } = await rig(mine())
  const c = fake.screens[0]!
  const ask = (prompt: BrowserPrompt | null) => act(() => c.handlers.message({ type: 'prompt', prompt }))
  const sheet = () => within(screen.getByRole('dialog'))
  ask({ id: 'q1', kind: 'dialog', dialog: 'confirm', message: '로그인할까요?' })
  expect(sheet().getByText('로그인할까요?')).toBeTruthy()
  fireEvent.click(sheet().getByRole('button', { name: '확인' }))
  ask({
    id: 'q2',
    kind: 'select',
    multiple: false,
    options: [{ label: '서울', selected: true }, { label: '제주', disabled: true }, { label: '부산' }],
  })
  expect((sheet().getByRole('option', { name: '제주' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(sheet().getByRole('option', { name: '부산' }))
  ask({ id: 'q3', kind: 'input', input: 'date', value: '2001-01-01', max: '2020-01-01' })
  const date = sheet().getByLabelText('날짜') as HTMLInputElement
  expect([date.type, date.value, date.max]).toEqual(['date', '2001-01-01', '2020-01-01'])
  fireEvent.change(date, { target: { value: '2001-02-03' } })
  fireEvent.click(sheet().getByRole('button', { name: '확인' }))
  ask({ id: 'q4', kind: 'dialog', dialog: 'confirm', message: '지울까요?' })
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

test('연결이 끊기면 다시 붙어 크기를 알리고, 해제된 기기면 붙지 않는다', async () => {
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

test('폰 화면을 껐다 켜면 바로 다시 붙는다', async () => {
  const { fake } = await rig(mine())
  const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  expect(fake.screens[0]!.closed).toBe(true)
  state.mockReturnValue('visible')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  expect(fake.screens).toHaveLength(2)
})

test('새 창이 앞으로 오고 닫히면 돌아온다', async () => {
  const { fake, push } = await rig(mine())
  push(mine({ pages: [page(1), page(2, { openerId: 'sp_a-1-p1' })] }))
  await wait()
  expect(fake.screens.at(-1)).toMatchObject({ pageId: 'sp_a-1-p2', closed: false })
  expect(fake.screens[0]!.closed).toBe(true)
  push(mine({ pages: [page(1)] }))
  await wait()
  expect(fake.screens.at(-1)).toMatchObject({ pageId: 'sp_a-1-p1', closed: false })
})

test('다른 페이지에서 연 새 창이 닫히면 그 페이지로 돌아온다', async () => {
  const last = { pageId: 'sp_a-1-p1' } as NonNullable<BrowserSpaceView['last']>
  const { fake, push } = await rig(mine({ last, pages: [page(1), page(2)] }))
  fireEvent.click(screen.getByRole('button', { name: '페이지 2' }))
  push(mine({ last, pages: [page(1), page(2), page(3, { openerId: 'sp_a-1-p2' })] }))
  await wait()
  expect(fake.screens.at(-1)).toMatchObject({ pageId: 'sp_a-1-p3', closed: false })
  push(mine({ last, pages: [page(1), page(2)] }))
  await wait()
  expect(fake.screens.at(-1)).toMatchObject({ pageId: 'sp_a-1-p2', closed: false })
})

test('자판을 연 채 새 창이 오거나 맥에서 가져가도 단추가 남는다', async () => {
  const { push } = await rig(mine())
  const typing = () => fireEvent.click(screen.getByRole('button', { name: '자판' }))
  typing()
  expect(screen.queryByRole('button', { name: '서하에게 돌려주기' })).toBeNull()
  push(mine({ pages: [page(1), page(2, { openerId: 'sp_a-1-p1' })] }))
  await wait()
  expect(screen.getByRole('button', { name: '서하에게 돌려주기' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '자판' }).getAttribute('aria-pressed')).toBe('false')
  push(mine())
  await wait()
  typing()
  push(space({ state: 'user', running: false }))
  await wait()
  expect(screen.getByRole('button', { name: '여기서 조작' })).toBeTruthy()
})

test('누르는 중에 시스템이 가로채면 누른 것을 취소한다', async () => {
  const { fake } = await rig(mine())
  const at = { pointerId: 1, button: 0, clientX: 180, clientY: 150 }
  fireEvent.pointerDown(canvas(), at)
  fireEvent.pointerCancel(canvas(), at)
  expect(inputs(fake.screens[0]!)).toEqual([touch('begin'), touch('cancel')])
})

test('부탁 카드에서 이어받는다', async () => {
  const { fake } = await rig(
    space({ state: 'waiting', running: false, ask: { id: 'a1', kind: 'handoff', reason: '로그인해 주세요' } }),
  )
  const card = within(screen.getByRole('group', { name: /서하의 부탁/ }))
  expect(card.getByText('로그인해 주세요')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '이어받기' }))
  await wait()
  expect(fake.browserCalls).toEqual(['take sp_a-1 remote'])
})

test('자판 높이는 앱 뿌리가 빼므로 공간 칸이 또 빼지 않는다', async () => {
  const vv = Object.assign(new EventTarget(), { height: window.innerHeight - 300, offsetTop: 0, scale: 1 })
  vi.stubGlobal('visualViewport', vv)
  await rig(mine())
  fireEvent.click(screen.getByRole('button', { name: '자판' }))
  act(() => void vv.dispatchEvent(new Event('resize')))
  expect((document.querySelector('section') as HTMLElement).style.paddingBottom).toBe('16px')
})
