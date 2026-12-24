import { elementMessage, type BrowserSpaceView, type PickedElement } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore } from '../src/api/store.js'
import { BrowserPane } from '../src/browser/BrowserPane.js'
import { SpacePane } from '../src/browser/SpacePane.js'
import { I18nProvider } from '../src/i18n/index.js'
import { installBridge, removeBridge } from './browser-bridge.js'
import { connectedHost, fakeClient, summary } from './fake-client.js'

beforeEach(() => {
  installBridge()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  removeBridge()
  vi.unstubAllGlobals()
})
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

const page = (id: string) => ({ id, url: 'https://a.example/', title: '가', loading: false, canGoBack: false })
const element: PickedElement = {
  url: 'https://a.example/',
  selector: '#buy',
  html: '<button id="buy">사기</button>',
  styles: { color: 'red' },
  image: 'AAAA',
}
const space: BrowserSpaceView = {
  id: 'sp_a',
  name: '조사',
  state: 'user',
  running: false,
  pages: [page('sp_a-p1')],
  session: { hostId: 'h1', sessionId: 's2' },
}

async function rig(kind: 'mine' | 'space' = 'mine') {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  const push = (pages = [page('me-p1')], spaces = [space]) =>
    act(() => fake.emit({ v: 1, type: 'browser.changed', available: true, pages, spaces }))
  push()
  act(() =>
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ title: '첫 채팅' }), summary({ sessionId: 's2', title: '공간 채팅' })],
      available: ['claude'],
    }),
  )
  const ui = (active = true) => (
    <I18nProvider lang="ko">
      {kind === 'mine' ? (
        <BrowserPane store={store} tab={{ id: 't', kind: 'browser', pageId: 'me-p1', title: '가' }} active={active} />
      ) : (
        <SpacePane store={store} tab={{ id: 't', kind: 'space', spaceId: 'sp_a', title: '조사' }} active={active} />
      )}
    </I18nProvider>
  )
  const view = render(ui())
  fake.browserCalls.length = 0
  const button = () => screen.getByRole('button', { name: '요소 골라 보내기' })
  const pick = async (e: PickedElement | null = element) => {
    fireEvent.click(button())
    await flush()
    fake.picks.at(-1)!(e)
    await flush()
  }
  return { fake, store, button, pick, push, show: (active: boolean) => view.rerender(ui(active)), view }
}
const target = () => screen.getByLabelText<HTMLSelectElement>('보낼 채팅')
const say = (v: string) => fireEvent.change(screen.getByLabelText('할 말'), { target: { value: v } })
const send = () => screen.getByRole<HTMLButtonElement>('button', { name: '보내기' })

test('고르는 동안 다시 누르거나, Esc를 누르거나, 탭을 떠나면 취소한다', async () => {
  const { fake, button, show, view } = await rig()
  for (const leave of [
    () => fireEvent.click(button()),
    () => fireEvent.keyDown(window, { key: 'Escape' }),
    () => show(false),
    () => view.unmount(),
  ]) {
    show(true)
    fireEvent.click(button())
    await flush()
    expect(button().getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText(/페이지에서 보낼 요소를 누르세요/)).toBeTruthy()
    leave()
    await flush()
    expect(fake.browserCalls.splice(0)).toEqual(['pick me-p1', 'cancel me-p1'])
    if (screen.queryByRole('button', { name: '요소 골라 보내기' }))
      expect(button().getAttribute('aria-pressed')).toBe('false')
  }
})

test('보낼 글을 그대로 보여 주고, 그 글과 그림을 보낸 뒤 대화를 연다', async () => {
  const { fake, store, pick } = await rig()
  await pick(null)
  expect(screen.queryByRole('dialog')).toBeNull()
  await pick()
  // 어느 채팅인지 모르면 고르게 한다.
  expect(target().value).toBe('')
  say('색을 바꿔 줘')
  expect(send().disabled).toBe(true)
  fireEvent.change(target(), { target: { value: 'h1/s1' } })
  const shown = screen.getByLabelText('보낼 글').textContent
  expect(shown).toBe(elementMessage(element, '색을 바꿔 줘'))
  fireEvent.click(send())
  await flush()
  expect(fake.elements).toEqual([{ hostId: 'h1', sessionId: 's1', text: shown, images: ['AAAA'] }])
  fireEvent.click(screen.getByRole('button', { name: '대화 열기' }))
  expect(store.get().tabs.at(-1)).toMatchObject({ kind: 'agent', sessionId: 's1' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('할 말이 없으면 보내지 않고, 그림을 빼고 보낼 수 있다', async () => {
  const { fake, pick } = await rig()
  await pick()
  fireEvent.change(target(), { target: { value: 'h1/s1' } })
  say('  ')
  expect(send().disabled).toBe(true)
  say('고쳐 줘')
  fake.browserFail.error = new ApiFailure({ code: 'no_images', message: '' })
  fireEvent.click(send())
  await flush()
  expect(screen.getByRole('alert').textContent).toContain('그림을 빼고')
  fake.browserFail.error = undefined
  fireEvent.click(screen.getByLabelText('그림도 보내기'))
  fireEvent.click(send())
  await flush()
  expect(fake.elements).toEqual([{ hostId: 'h1', sessionId: 's1', text: expect.any(String) }])
})

test('비밀 값이 보이는 자리면 그림이 없는 이유를 알린다', async () => {
  const { pick } = await rig()
  const { image, ...rest } = element
  expect(image).toBeTruthy()
  await pick({ ...rest, noImage: 'secret' })
  expect(screen.queryByLabelText('그림도 보내기')).toBeNull()
  expect(screen.getByText(/비밀번호가 보여/)).toBeTruthy()
})

test('공간에서 고르면 그 공간을 만든 채팅을 먼저 고르고, 조작하지 않는 공간에는 버튼이 없다', async () => {
  const { pick, push } = await rig('space')
  await pick()
  expect(target().value).toBe('h1/s2')
  fireEvent.keyDown(window, { key: 'Escape' })
  push([], [{ ...space, state: 'agent' }])
  expect(screen.queryByRole('button', { name: '요소 골라 보내기' })).toBeNull()
})

test('맥의 krill 앱이 아니면 버튼이 없다', async () => {
  removeBridge()
  await rig()
  expect(screen.queryByRole('button', { name: '요소 골라 보내기' })).toBeNull()
})

test('메모를 여러 개 모아 한 번에 보내고, 적은 것은 닫아도 남는다', async () => {
  const { fake, pick } = await rig()
  await pick()
  say('색을 바꿔 줘')
  fireEvent.click(screen.getByRole('button', { name: '요소 더 고르기' }))
  await act(() => new Promise((r) => setTimeout(r, 5)))
  expect(screen.queryByRole('dialog')).toBeNull()
  fake.picks.at(-1)!({ ...element, selector: '#cart', image: 'BBBB' })
  await flush()
  const second = within(screen.getByRole('group', { name: '2. #cart' }))
  // 말을 적지 않은 메모가 있으면 보내지 않고, 닫으면 그 메모만 버린다.
  fireEvent.change(target(), { target: { value: 'h1/s1' } })
  expect(send().disabled).toBe(true)
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: '메모 1' }))
  expect(screen.getByLabelText<HTMLTextAreaElement>('할 말').value).toBe('색을 바꿔 줘')
  expect(second).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '요소 더 고르기' }))
  await act(() => new Promise((r) => setTimeout(r, 5)))
  fake.picks.at(-1)!({ ...element, selector: '#cart', image: 'BBBB' })
  await flush()
  const again = within(screen.getByRole('group', { name: '2. #cart' }))
  fireEvent.change(again.getByLabelText('할 말'), { target: { value: '왜 여기 있어?' } })
  fireEvent.click(again.getByLabelText('고치지 말고 답만 받기'))
  fireEvent.change(target(), { target: { value: 'h1/s1' } })
  fireEvent.click(send())
  await flush()
  expect(fake.elements).toHaveLength(1)
  expect(fake.elements[0]!.images).toEqual(['AAAA', 'BBBB'])
  expect(fake.elements[0]!.text).toMatch(
    /메모 2개[^]*## 1\. 색을 바꿔 줘[^]*1번째 첨부[^]*## 2\. 왜 여기 있어\?\n\(질문/,
  )
  // 보낸 것은 비운다.
  fireEvent.click(screen.getAllByRole('button', { name: '닫기' }).at(-1)!)
  expect(screen.queryByRole('button', { name: /^메모/ })).toBeNull()
})

test('복사로 고르면 창 없이 요소의 글을 클립보드에 넣는다', async () => {
  const wrote: string[] = []
  vi.stubGlobal('navigator', {
    platform: 'MacIntel',
    clipboard: { writeText: async (v: string) => void wrote.push(v) },
  })
  let command: ((c: string) => void) | undefined
  window.pitter!.onCommand = (cb) => {
    command = cb as never
    return () => {}
  }
  const { fake } = await rig()
  act(() => command!('browser-copy'))
  expect(screen.getByRole('status').textContent).toContain('복사할 요소')
  await flush()
  fake.picks.at(-1)!(element)
  await flush()
  expect(wrote).toEqual([elementMessage(element, '').trimStart()])
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('복사했어요')
})
