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
/** 그림 한 장이 온 것처럼 한다. */
const draw = (c: FakeScreen) =>
  act(async () => {
    c.handlers.frame(encodeDeviceFrame(1, 0, 0, 0, new Uint8Array([1])).buffer as ArrayBuffer)
    await vi.advanceTimersByTimeAsync(0)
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
    fireEvent.click(screen.getByRole('button', { name: '스페이스' }))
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

test('보기는 화면 전송으로 그리고, 누른 자리를 표시한다', async () => {
  const { fake, store, push, open } = await rig()
  await open()
  expect(fake.screens.map((c) => c.pageId)).toEqual(['sp_a-1-p1'])
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  await draw(fake.screens[0]!)
  expect(drawImage).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('img', { name: '페이지 1' })).toBeTruthy()
  push(space({ last: { at: 1, do: 'click', pageId: 'sp_a-1-p1', point: { x: 640, y: 200 } } }))
  const cursor = () => document.querySelector<HTMLElement>('.agent-cursor')?.style.transform
  await wait(2000)
  expect(cursor()).toContain('translate3d(320px, 100px, 0)')
  // 다른 페이지에서 한 동작은 표시하지 않는다.
  push(space({ last: { at: 1, do: 'click', pageId: 'sp_a-1-p9', point: { x: 0, y: 0 } } }))
  expect(cursor()).toContain('translate3d(320px, 100px, 0)')
  // 공간이 바뀌어도 다시 붙지 않고, 보기를 멈추면 끊는다.
  expect(fake.screens).toHaveLength(1)
  expect(fake.screens[0]!.sent).toEqual([])
  // 곧 누를 자리가 오면 커서가 닿은 뒤에 답한다.
  act(() => fake.screens[0]!.handlers.message({ type: 'cursor', n: 3, x: 0.25, y: 0.5, press: true }))
  expect(fake.screens[0]!.sent).toEqual([])
  await wait(2000)
  expect(fake.screens[0]!.sent).toEqual([{ type: 'arrived', n: 3 }])
  expect(cursor()).toContain('translate3d(160px, 200px, 0)')
  act(() => store.closeTab('space-sp_a-1'))
  expect(fake.screens[0]!.closed).toBe(true)
  expect(bridge).toEqual([])
})

test('에이전트가 쓰는 페이지를 따라가고, 고르면 그 페이지에 머문다', async () => {
  const pages = [page(1), page(2)]
  const { push, open } = await rig([space({ pages, last: { at: 1, do: 'click', pageId: 'sp_a-1-p2' } })])
  await open()
  const on = () =>
    screen
      .getAllByRole('button', { pressed: true })
      // 앱 레일의 켜진 버튼은 뺀다.
      .filter((b) => !b.closest('nav'))
      .map((b) => b.textContent)
  expect(on()).toEqual(['페이지 2'])
  fireEvent.click(screen.getByRole('button', { name: '페이지 1' }))
  push(space({ pages, last: { at: 2, do: 'fill', pageId: 'sp_a-1-p2' } }))
  expect(on()).toEqual(['페이지 1'])
  // 고른 페이지가 닫히면 다시 따라간다.
  push(space({ pages: [page(2), page(3)], last: { at: 2, do: 'fill', pageId: 'sp_a-1-p2' } }))
  expect(on()).toEqual(['페이지 2'])
})

test('쉬는 페이지, 빈 공간, 중단된 공간은 그림 대신 이유를 보인다', async () => {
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

test('⌘R은 공간 탭을 보는 동안 Pitter 화면을 다시 읽지 않는다', async () => {
  const { store, open } = await rig()
  await open()
  const reload = vi.fn()
  reloadActive(store, reload)
  expect(reload).not.toHaveBeenCalled()
})

const pane = () => screen.getByRole('region', { name: '요금제 조사' })
const button = (name: string | RegExp) => within(pane()).getByRole('button', { name })
/** 사용자가 조작하는 공간. 자리 크기는 jsdom에서 0이라 정해 준다. */
const mine = (over: Partial<BrowserSpaceView> = {}) =>
  space({ state: 'user', running: false, who: '서하', pages: [page(1, { site: 'site1.example' })], ...over })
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

test('가져오면 페이지를 칸에 놓고, 돌려주면 다시 보기만 한다', async () => {
  stubArea()
  const { fake, push, open } = await rig([space({ who: '서하' })])
  await open()
  fireEvent.click(button('가져오기'))
  await wait()
  expect(fake.browserCalls).toEqual(['take sp_a-1'])
  bridge.length = 0
  push(mine())
  await wait(1000)
  expect(within(pane()).getByText('내가 조작 중')).toBeTruthy()
  expect(bridge).toEqual(['place sp_a-1-p1 10,100 600x400'])
  fireEvent.click(button('서하에게 돌려주기'))
  await wait()
  expect(fake.browserCalls.at(-1)).toBe('return sp_a-1')
  push(space({ who: '서하' }))
  await wait()
  expect(bridge).toContain('detach sp_a-1-p1')
  expect(fake.screens.at(-1)).toMatchObject({ pageId: 'sp_a-1-p1', closed: false })
})

test('폰에서 조작 중이면 맥은 보기만 하고, 여기서 조작을 누르면 가져온다', async () => {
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

test('가져온 공간에서는 주소로 옮기고 새로고침할 수 있다', async () => {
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

test('로그인 저장은 꺼진 채로 시작하고, 켠 때만 그 사이트를 저장한다', async () => {
  stubArea()
  const { fake, push, open } = await rig([mine()])
  await open()
  const box = () => within(pane()).getByRole('checkbox', { name: /site1\.example 로그인/ }) as HTMLInputElement
  expect(box().checked).toBe(false)
  fireEvent.click(box())
  // 다른 사이트에는 고른 것을 쓰지 않는다.
  push(mine({ pages: [page(1, { site: 'other.example' })] }))
  expect((within(pane()).getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
  // 로그인하느라 다른 사이트에 다녀와도 처음 고른 것은 남는다.
  push(mine())
  expect(box().checked).toBe(true)
  fireEvent.click(button('서하에게 돌려주기'))
  await wait()
  expect(fake.browserCalls).toEqual(['return sp_a-1 site1.example'])
})

test('가져온 공간에서 열린 새 창으로 옮겨 간다', async () => {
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

test('보기만 할 때 페이지를 누르면 가져오기를 안내한다', async () => {
  const { fake, open } = await rig()
  await open()
  await draw(fake.screens[0]!)
  expect(within(pane()).queryByRole('status')).toBeNull()
  fireEvent.click(screen.getByRole('img', { name: '페이지 1' }))
  expect(within(pane()).getByRole('status').textContent).toMatch(/가져오기/)
  await wait(5000)
  expect(within(pane()).queryByRole('status')).toBeNull()
})

test('로그인 승인 카드는 무엇을 누구에게 허용하는지 보이고, 본 요청에만 답한다', async () => {
  const { fake, push, open } = await rig([
    space({
      state: 'waiting',
      running: false,
      who: '서하',
      ticket: 'KRL-12',
      ask: { id: 'a1', kind: 'login', site: 'example.com' },
    }),
  ])
  await open()
  const card = screen.getByRole('group', { name: /example\.com 로그인/ })
  for (const text of [/요금제 조사/, /서하/, /KRL-12/, /하위 주소/]) expect(card.textContent).toMatch(text)
  expect(within(card).queryByText(/항상/)).toBeNull()
  fireEvent.click(within(card).getByRole('button', { name: '이번만 허용' }))
  await wait()
  expect(fake.browserCalls).toEqual(['answer sp_a-1 a1 true'])
  push(space({ state: 'waiting', running: false, ask: { id: 'a2', kind: 'login', site: 'bank.example' } }))
  fireEvent.click(within(screen.getByRole('group', { name: /bank\.example/ })).getByRole('button', { name: '거절' }))
  await wait()
  expect(fake.browserCalls.at(-1)).toBe('answer sp_a-1 a2 false')
})

test('넘겨받은 일은 이유를 보이고 이어받거나 거절한다', async () => {
  const { fake, open } = await rig([
    space({
      state: 'waiting',
      running: false,
      who: '서하',
      ask: { id: 'a1', kind: 'handoff', reason: '인증 번호를 입력해 주세요' },
    }),
  ])
  await open()
  const card = screen.getByRole('group', { name: /서하.*부탁/ })
  expect(within(card).getByText('인증 번호를 입력해 주세요')).toBeTruthy()
  fireEvent.click(within(card).getByRole('button', { name: '이어받기' }))
  await wait()
  expect(fake.browserCalls).toEqual(['take sp_a-1'])
})

test('목록에서 답이 필요한 공간이 맨 위에 온다', async () => {
  await rig([
    space({ id: 'sp_b-1', name: '문서' }),
    mine({ id: 'sp_c-1', name: '내 것' }),
    space({ id: 'sp_d-1', name: '로그인', state: 'waiting', ask: { id: 'a', kind: 'handoff', reason: 'x' } }),
  ])
  fireEvent.click(screen.getByRole('button', { name: '스페이스' }))
  const rows = within(screen.getByRole('group', { name: '브라우저 공간' }))
    .getAllByRole('button')
    .map((b) => b.textContent)
  expect(rows[0]).toMatch(/로그인.*답 필요/)
  expect(rows.slice(1).join()).toMatch(/문서.*조작 중.*내 것.*내가 조작 중/)
})

test('에이전트가 남긴 공간은 돌려줄 곳이 없다', async () => {
  stubArea()
  const { open } = await rig([mine({ kept: true })])
  await open()
  expect(within(pane()).queryByRole('button', { name: /돌려주기/ })).toBeNull()
  expect(button('공간 끝내기')).toBeTruthy()
})

test('알림이 페이지와 겹치면 그만큼 페이지를 줄인다', async () => {
  stubArea()
  const { store, open } = await rig([mine()])
  await open()
  expect(bridge.at(-1)).toBe('place sp_a-1-p1 10,100 600x400')
  act(() => store.notify(new Error('실패')))
  await wait()
  expect(bridge.at(-1)).toBe('place sp_a-1-p1 10,100 600x342')
})

test('헤더 수에 답이 필요한 공간을 더하고, 누르면 그 공간을 연다', async () => {
  const { store } = await rig([
    space(),
    space({ id: 'sp_d-1', name: '로그인', state: 'waiting', ask: { id: 'a', kind: 'handoff', reason: 'x' } }),
  ])
  fireEvent.click(screen.getByRole('button', { name: '확인 필요 1' }))
  await wait()
  expect(store.get().tabs).toMatchObject([{ kind: 'space', spaceId: 'sp_d-1' }])
})
