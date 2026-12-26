import { elementMessage, type BrowserSpaceView, type PickedElement } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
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
  /** 요소를 고르고 카드에 적어 보내기 창까지 연다. */
  const note = async (words: string, e: PickedElement = element) => {
    await pick(e)
    say(words)
    fireEvent.click(screen.getByRole('button', { name: '남기고 보내기…' }))
  }
  return { fake, store, button, pick, note, push, show: (active: boolean) => view.rerender(ui(active)), view }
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
  const { fake, store, pick, note } = await rig()
  await pick(null)
  expect(screen.queryByRole('group')).toBeNull()
  await note('색을 바꿔 줘')
  // 어느 채팅인지 모르면 고르게 한다.
  expect(target().value).toBe('')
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
  const { fake, note } = await rig()
  await note('고쳐')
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
  const { note } = await rig()
  const { image, ...rest } = element
  expect(image).toBeTruthy()
  await note('고쳐', { ...rest, noImage: 'secret' })
  expect(screen.queryByLabelText('그림도 보내기')).toBeNull()
  expect(screen.getByText(/비밀번호가 보여/)).toBeTruthy()
})

test('공간에서 고르면 그 공간을 만든 채팅을 먼저 고르고, 조작하지 않는 공간에는 버튼이 없다', async () => {
  const { note, push } = await rig('space')
  await note('고쳐')
  expect(target().value).toBe('h1/s2')
  fireEvent.keyDown(window, { key: 'Escape' })
  push([], [{ ...space, state: 'agent' }])
  expect(screen.queryByRole('button', { name: '요소 골라 보내기' })).toBeNull()
})

test('맥의 Pitter 앱이 아니면 버튼이 없다', async () => {
  removeBridge()
  await rig()
  expect(screen.queryByRole('button', { name: '요소 골라 보내기' })).toBeNull()
})

const card = () => screen.queryByRole('group', { name: '메모 적기' })
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const later = () => act(() => new Promise((r) => setTimeout(r, 5)))
const cart: PickedElement = { ...element, selector: '#cart', ref: 'f:2', image: 'BBBB' }
const buy: PickedElement = { ...element, ref: 'f:1', label: 'button 사기' }

test('메모를 남기면 이어서 고르고, 요소에 번호를 붙이고, 모아서 한 번에 보낸다', async () => {
  const { fake, button, pick } = await rig()
  await pick(buy)
  expect(card()!.textContent).toContain('button 사기')
  // 말을 적지 않으면 남기지 못한다.
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^남기기/ }).disabled).toBe(true)
  say('색을 바꿔 줘')
  fireEvent.keyDown(screen.getByLabelText('할 말'), { key: 'Enter', metaKey: true })
  expect(card()).toBeNull()
  await later()
  expect(fake.marks.at(-1)).toEqual([{ label: '1', selector: '#buy', ref: 'f:1' }])
  expect(button().getAttribute('aria-pressed')).toBe('true')
  fake.picks.at(-1)!(cart)
  await flush()
  say('왜 여기 있어?')
  fireEvent.click(screen.getByRole('radio', { name: '질문' }))
  press('남기고 보내기…')
  expect(fake.marks.at(-1)!.map((m) => m.label)).toEqual(['1', '2'])
  fireEvent.change(target(), { target: { value: 'h1/s1' } })
  fireEvent.click(send())
  await flush()
  expect(fake.elements[0]!.images).toEqual(['AAAA', 'BBBB'])
  expect(fake.elements[0]!.text).toMatch(
    /2 notes[^]*## 1\. 색을 바꿔 줘[^]*attachment 1[^]*## 2\. 왜 여기 있어\?\n\(This is a question/,
  )
  // 보낸 것은 번호까지 비운다.
  fireEvent.click(screen.getAllByRole('button', { name: '닫기' }).at(-1)!)
  expect(screen.queryByRole('button', { name: /^메모/ })).toBeNull()
  expect(fake.marks.at(-1)).toEqual([])
})

test('Shift로 여러 요소를 골라 메모 하나로 보내고, 같은 것을 다시 누르면 뺀다', async () => {
  const { fake, pick } = await rig()
  await pick({ ...buy, more: true })
  expect(card()).toBeNull()
  await later()
  expect(fake.marks.at(-1)).toEqual([{ label: '1', selector: '#buy', ref: 'f:1', outline: true }])
  fake.picks.at(-1)!({ ...cart, more: true })
  await flush()
  await later()
  screen.getByText(/요소 2개를 골랐어요/)
  fake.picks.at(-1)!({ ...cart, more: true })
  await flush()
  await later()
  screen.getByText(/요소 1개를 골랐어요/)
  fake.picks.at(-1)!(cart)
  await flush()
  say('맞춰 줘')
  press('1번 요소 빼기')
  // 요소를 빼도 적던 글은 남는다.
  expect(screen.getByLabelText<HTMLTextAreaElement>('할 말').value).toBe('맞춰 줘')
  press('요소 더 고르기')
  await later()
  fake.picks.at(-1)!(buy)
  await flush()
  expect(screen.getByLabelText<HTMLTextAreaElement>('할 말').value).toBe('맞춰 줘')
  press('남기고 보내기…')
  screen.getByRole('group', { name: '요소 2개: #cart 외' })
  fireEvent.change(target(), { target: { value: 'h1/s1' } })
  fireEvent.click(send())
  await flush()
  expect(fake.elements[0]!.images).toEqual(['BBBB', 'AAAA'])
  expect(fake.elements[0]!.text).toMatch(/Element 1\n[^]*#cart[^]*Element 2\n[^]*#buy/)
})

test('바깥 요소로 옮겼다가 안으로 가면 온 길을 되짚는다', async () => {
  const { fake, pick } = await rig()
  await pick(buy)
  say('여기')
  fake.steps.push({ ...element, selector: 'main', ref: 'f:9', label: 'main' })
  press('바깥 요소 고르기 (↑)')
  await flush()
  expect(card()!.textContent).toContain('main')
  expect(screen.getByLabelText<HTMLTextAreaElement>('할 말').value).toBe('여기')
  press('안쪽 요소 고르기 (↓)')
  await flush()
  expect(card()!.textContent).toContain('button 사기')
  expect(fake.browserCalls.filter((c) => c.startsWith('step'))).toEqual(['step me-p1 f:1 parent'])
  // 더 갈 곳이 없으면 그대로 둔다.
  press('안쪽 요소 고르기 (↓)')
  await flush()
  expect(card()!.textContent).toContain('button 사기')
})

test('글이 비어 있으면 방향키로 고른 요소를 옮기고, 글이 있으면 커서만 움직인다', async () => {
  const { fake, pick } = await rig()
  await pick(buy)
  const key = async (k: string, more = {}) => {
    const passed = fireEvent.keyDown(screen.getByLabelText('할 말'), { key: k, ...more })
    await flush()
    return passed
  }
  const steps = () => fake.browserCalls.filter((c) => c.startsWith('step'))
  fake.steps.push({ ...element, selector: 'main', ref: 'f:9', label: 'main' })
  expect(await key('ArrowUp')).toBe(false)
  fake.steps.push({ ...element, selector: 'aside', ref: 'f:10', label: 'aside' })
  await key('ArrowRight')
  expect(card()!.textContent).toContain('aside')
  // 옆으로 간 뒤의 안쪽은 올라온 길이 아니라 그 요소의 안쪽이다.
  await key('ArrowDown')
  await key('ArrowLeft')
  const all = ['step me-p1 f:1 parent', 'step me-p1 f:9 next', 'step me-p1 f:10 child', 'step me-p1 f:10 previous']
  expect(steps()).toEqual(all)
  expect(await key('ArrowUp', { shiftKey: true })).toBe(true)
  say('적는 중')
  expect(await key('ArrowUp')).toBe(true)
  expect(steps()).toEqual(all)
})

test('Esc는 카드만 닫고 이어서 고르며, 적던 글은 그 요소에 남는다. 한 번 더 누르면 끝난다', async () => {
  const { fake, button, pick } = await rig()
  await pick(buy)
  say('적던 글')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(card()).toBeNull()
  await later()
  fake.picks.at(-1)!(buy)
  await flush()
  expect(screen.getByLabelText<HTMLTextAreaElement>('할 말').value).toBe('적던 글')
  fireEvent.keyDown(window, { key: 'Escape' })
  await later()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(button().getAttribute('aria-pressed')).toBe('false')
  expect(screen.queryByRole('button', { name: /^메모/ })).toBeNull()
})

test('붙인 그림은 요소의 그림 뒤에 함께 보내고, 뺄 수 있다', async () => {
  const { fake, pick } = await rig()
  await pick(buy)
  const file = (v: string) => new File([v], 'a.png', { type: 'image/png' })
  fireEvent.paste(screen.getByLabelText('할 말'), {
    clipboardData: { files: [file('가'), file('나')], items: [], getData: () => '' },
  })
  await screen.findByRole('button', { name: '붙인 그림 2 빼기' })
  press('붙인 그림 1 빼기')
  say('이렇게')
  press('남기고 보내기…')
  fireEvent.click(screen.getByLabelText('그림도 보내기'))
  fireEvent.change(target(), { target: { value: 'h1/s1' } })
  fireEvent.click(send())
  await flush()
  expect(fake.elements[0]!.images).toEqual([btoa(unescape(encodeURIComponent('나')))])
})

test('다른 주소로 옮기면 번호를 지우고, 돌아오면 다시 붙인다', async () => {
  const { fake, pick, push } = await rig()
  await pick(buy)
  say('색')
  press('남기고 보내기…')
  const at = (url: string) => push([{ ...page('me-p1'), url }])
  at('https://b.example/')
  expect(fake.marks.at(-1)).toEqual([])
  at('https://a.example/')
  expect(fake.marks.at(-1)).toHaveLength(1)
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

test('가리킨 채 C나 S로 복사하면 앱의 클립보드에 넣고 이어서 고른다', async () => {
  const wrote: object[] = []
  let ok = true
  let command: ((c: string) => void) | undefined
  window.pitter!.onCommand = (cb) => {
    command = cb as never
    return () => {}
  }
  window.pitter!.browser!.copy = async (what) => (wrote.push(what), ok)
  const { fake, store } = await rig()
  act(() => command!('browser-copy'))
  await flush()
  const choose = async (e: PickedElement | null) => {
    fake.picks.at(-1)!(e)
    await flush()
    await later()
  }
  await choose({ ...element, key: 'c' })
  expect(wrote).toEqual([{ text: elementMessage(element, '').trimStart() }])
  expect(screen.getByRole('status').textContent).toBe('복사했어요')
  await choose({ ...element, key: 's' })
  expect(wrote.at(-1)).toEqual({ png: 'AAAA' })
  expect(screen.getByRole('status').textContent).toBe('그림을 복사했어요')
  // 그림이 없으면 까닭을 알리고, 클립보드는 그대로 둔다.
  const { image: _image, ...bare } = element
  await choose({ ...bare, key: 's', noImage: 'secret' })
  expect(wrote).toHaveLength(2)
  expect(JSON.stringify(store.get().notices)).toContain('비밀번호가 보이는 자리')
  ok = false
  await choose({ ...element, key: 'c' })
  expect(JSON.stringify(store.get().notices)).toContain('클립보드에 넣지 못했어요')
  expect(fake.picks).toHaveLength(5)
  await choose(null)
  expect(fake.picks).toHaveLength(5)
  expect(screen.queryByText(/복사할 요소를/)).toBeNull()
})
