import type { BrowserPage } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore, type BrowserTab } from '../src/api/store.js'
import { BrowserPane, reloadActive } from '../src/browser/BrowserPane.js'
import { FILE_DRAG } from '../src/git/file-drag.js'
import { I18nProvider } from '../src/i18n/index.js'
import { installBridge, removeBridge } from './browser-bridge.js'
import { connectedHost, fakeClient } from './fake-client.js'

vi.mock('../src/voice/recorder.js', () => ({
  recordMic: async (on: (s: Float32Array) => void) => {
    on(new Float32Array(8000))
    return { stop: async () => undefined }
  },
}))
let bridge: string[]
const rects = new Map<string, [number, number, number, number]>()
beforeEach(() => {
  bridge = installBridge()
  rects.clear()
  rects.set('page', [270, 120, 600, 400])
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const [x, y, w, h] = rects.get(this.dataset.rect ?? '') ?? [0, 0, 0, 0]
    return new DOMRect(x, y, w, h)
  })
  vi.stubGlobal(
    'DOMRect',
    class {
      constructor(
        readonly x: number,
        readonly y: number,
        readonly width: number,
        readonly height: number,
      ) {}
      get left() {
        return this.x
      }
      get top() {
        return this.y
      }
      get right() {
        return this.x + this.width
      }
      get bottom() {
        return this.y + this.height
      }
    },
  )
})
afterEach(() => {
  removeBridge()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const PLACED = 'place me-p1 270,120 600x400'
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)))

async function rig(over: Partial<BrowserPage> = {}, opts: { remoteWorktree?: boolean; login?: 'locked' | 'off' } = {}) {
  const fake = fakeClient({ hosts: [connectedHost(), connectedHost({ id: 'h2', name: 'Studio', isLocal: false })] })
  const store = createPitterStore(fake.client)
  store.start()
  await settle()
  if (opts.remoteWorktree) store.selectWorktree({ hostId: 'h2', worktreeId: 'w' })
  const push = (o: Partial<BrowserPage> = {}) =>
    act(() =>
      fake.emit({
        v: 1,
        type: 'browser.changed',
        available: true,
        spaces: [],
        ...(opts.login ? { login: opts.login } : {}),
        pages: [{ id: 'me-p1', url: 'https://example.com/a', title: '예시', loading: false, canGoBack: false, ...o }],
      }),
    )
  push(over)
  const tab = store.get().tabs[0] as BrowserTab
  const ui = (active: boolean, extra?: React.ReactNode) => (
    <I18nProvider lang="en">
      <BrowserPane store={store} tab={tab} active={active} />
      {extra}
    </I18nProvider>
  )
  const r = render(ui(true))
  await settle()
  return {
    fake,
    store,
    push,
    show: (active: boolean, extra?: React.ReactNode) => r.rerender(ui(active, extra)),
    unmount: r.unmount,
  }
}
const address = () => screen.getByRole('combobox', { name: 'Address' }) as HTMLInputElement

test('보이는 탭만 페이지를 놓고, 가리거나 없애면 뗀다', async () => {
  const t = await rig()
  expect(bridge.at(-1)).toBe(PLACED)
  t.show(false)
  expect(bridge.at(-1)).toBe('detach me-p1')
  t.show(true)
  expect(bridge.at(-1)).toBe(PLACED)
  t.unmount()
  expect(bridge.at(-1)).toBe('detach me-p1')
})

test('메뉴가 겹치면 정지 화면으로 바꾸고, 닫히면 페이지를 되돌린다', async () => {
  const t = await rig()
  rects.set('menu', [276, 78, 280, 300])
  t.show(true, <div role="menu" data-rect="menu" />)
  await settle()
  expect(bridge.slice(-2)).toEqual(['capture me-p1', 'detach me-p1'])
  expect(document.querySelector('[data-still]')?.getAttribute('src')).toBe('data:image/jpeg;base64,AA')
  t.show(true)
  await settle()
  expect(bridge.at(-1)).toBe(PLACED)
  expect(document.querySelector('[data-still]')).toBeNull()
})

test('겹치지 않는 메뉴는 그대로 두고, 대화 상자는 늘 가린다', async () => {
  const t = await rig()
  rects.set('menu', [900, 100, 200, 200])
  t.show(true, <div role="menu" data-rect="menu" />)
  await settle()
  expect(bridge.at(-1)).toBe(PLACED)
  t.show(true, <div role="dialog" />)
  await settle()
  expect(bridge.at(-1)).toBe('detach me-p1')
})

test('주소를 적고 Enter를 누르면 옮기고, 뒤로·새로고침을 보낸다', async () => {
  const t = await rig()
  expect(address().value).toBe('https://example.com/a')
  expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(address(), { target: { value: 'localhost:5173' } })
  fireEvent.submit(address())
  await settle()
  t.push({ url: 'http://localhost:5173/', canGoBack: true })
  expect(address().value).toBe('http://localhost:5173/')
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
  expect(t.fake.browserCalls).toEqual(['navigate me-p1 localhost:5173', 'back me-p1', 'reload me-p1'])
})

test('주소를 고치는 중에 페이지가 바뀌어도 적던 글을 지우지 않고, Esc로 되돌린다', async () => {
  const t = await rig()
  fireEvent.change(address(), { target: { value: 'exam' } })
  t.push({ url: 'https://example.com/b' })
  expect(address().value).toBe('exam')
  fireEvent.keyDown(address(), { key: 'Escape' })
  // 처음에는 목록만 닫힌다.
  expect(address().value).toBe('exam')
  fireEvent.keyDown(address(), { key: 'Escape' })
  expect(address().value).toBe('https://example.com/b')
})

test('막힌 주소는 이유를 주소 줄 아래에 보인다', async () => {
  const t = await rig()
  t.fake.browserFail.error = new ApiFailure({ code: 'blocked_url', message: '서버 문구' })
  fireEvent.change(address(), { target: { value: 'localhost:47800' } })
  fireEvent.submit(address())
  await settle()
  expect(screen.getByRole('alert').textContent).toMatch(/Pitter/)
  expect(address().value).toBe('localhost:47800')
  expect(t.store.get().notices).toEqual([])
})

test('열지 못한 페이지는 떼고 이유와 다시 시도를 보인다', async () => {
  const t = await rig({ error: { code: -105, text: 'ERR_NAME_NOT_RESOLVED' } })
  expect(bridge.some((c) => c.startsWith('place'))).toBe(false)
  expect(screen.getByText(/ERR_NAME_NOT_RESOLVED/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(t.fake.browserCalls).toEqual(['navigate me-p1 https://example.com/a'])
})

test('빈 새 탭은 안내만 보이고 주소 칸에 초점을 준다', async () => {
  await rig({ url: 'about:blank', title: '' })
  expect(bridge.some((c) => c.startsWith('place'))).toBe(false)
  expect(address().value).toBe('')
  expect(document.activeElement).toBe(address())
  expect(screen.getByText(/sign-ins/i)).toBeTruthy()
})

test('빈 주소로 연 새 창(로그인 팝업)은 페이지를 보인다', async () => {
  await rig({ url: 'about:blank', openerId: 'me-p9' })
  expect(bridge.at(-1)).toBe(PLACED)
})

test('잠든 탭은 볼 때 한 번 연다', async () => {
  const t = await rig({ sleeping: true })
  expect(t.fake.browserCalls).toEqual(['reload me-p1'])
  expect(bridge.some((c) => c.startsWith('place'))).toBe(false)
  t.show(false)
  t.push({ loading: true })
  t.show(true)
  await settle()
  expect(t.fake.browserCalls).toHaveLength(1)
  expect(bridge.at(-1)).toBe(PLACED)
})

test('다른 기기의 워크트리를 보며 이 맥의 localhost를 열었으면 알리고, 그 기기에서 다시 열 수 있다', async () => {
  const t = await rig({ url: 'http://localhost:5173/' }, { remoteWorktree: true })
  fireEvent.click(within(screen.getByRole('note')).getByRole('button', { name: 'Open on Studio' }))
  expect(t.fake.browserCalls).toEqual(['act me-p1 {"do":"via","host":"h2"}'])
  t.push({ url: 'https://example.com/' })
  expect(screen.queryByRole('note')).toBeNull()
})

test('기기에서 연 탭은 기기 이름을 보이고, 이 맥으로 옮길 수 있다', async () => {
  const t = await rig({ url: 'http://localhost:5173/', via: 'h2' }, { remoteWorktree: true })
  expect(screen.queryByRole('note')).toBeNull()
  expect(screen.getByText('Studio', { selector: '.browser-chip' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Browser menu' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Open localhost on This Mac' }))
  expect(t.fake.browserCalls).toEqual(['act me-p1 {"do":"via","host":null}'])
  t.push({ url: 'http://localhost:5173/', via: 'h2', error: { code: -130, text: 'ERR_PROXY_CONNECTION_FAILED' } })
  expect(screen.getByText('Couldn’t connect to Studio.')).toBeTruthy()
  t.push({ url: 'http://localhost:5173/', via: 'gone' })
  expect(screen.getByText('Removed device')).toBeTruthy()
})

test('주소 줄은 보고 있는 워크트리의 기기를 함께 보낸다', async () => {
  const t = await rig({}, { remoteWorktree: true })
  fireEvent.change(address(), { target: { value: 'localhost:3000' } })
  fireEvent.submit(address().closest('form')!)
  await settle()
  expect(t.fake.browserCalls).toEqual(['navigate me-p1 localhost:3000 on h2'])
})

test('적다 만 주소는 초점을 잃으면 지금 페이지의 주소로 돌아간다', async () => {
  await rig()
  fireEvent.change(address(), { target: { value: 'bank.example' } })
  fireEvent.blur(address())
  expect(address().value).toBe('https://example.com/a')
})

test('⌘R은 보던 브라우저 탭만 다시 읽고, 다른 탭이면 Pitter 화면을 다시 읽는다', async () => {
  const t = await rig()
  const app = vi.fn()
  reloadActive(t.store, app)
  expect(t.fake.browserCalls).toEqual(['reload me-p1'])
  // 열지 못한 페이지는 그 주소로 다시 간다.
  t.push({ error: { code: -105, text: 'ERR' } })
  reloadActive(t.store, app)
  expect(t.fake.browserCalls.at(-1)).toBe('navigate me-p1 https://example.com/a')
  t.push({ url: 'about:blank' })
  reloadActive(t.store, app)
  expect(t.fake.browserCalls).toHaveLength(2)
  expect(app).not.toHaveBeenCalled()
  t.store.attachTerminal('h1', 'term-1', 'zsh')
  reloadActive(t.store, app)
  expect(app).toHaveBeenCalledOnce()
})

test('저장한 로그인을 아직 쓸 수 없으면 이유와 할 일을 알린다', async () => {
  const opts: { login?: 'locked' | 'off' } = { login: 'locked' }
  const t = await rig({}, opts)
  expect(screen.getByRole('note').textContent).toMatch(/Keychain/i)
  opts.login = 'off'
  t.push()
  fireEvent.click(screen.getByRole('button', { name: 'Start over' }))
  await settle()
  expect(t.fake.browserCalls).toContain('reset login')
  delete opts.login
  t.push()
  expect(screen.queryByRole('note')).toBeNull()
})

const DOC = { hostId: 'h1', worktreeId: 'w', path: 'docs/a.html' }
test('미리보기 탭은 파일의 경로를 보이고, 폴더 밖의 파일은 허락하면 다시 읽는다', async () => {
  const t = await rig({ url: 'pitter-preview://0/docs/a.html', doc: DOC })
  expect(address().value).toBe('docs/a.html')
  fireEvent.submit(address().form!)
  expect(t.fake.browserCalls.at(-1)).toBe('reload me-p1')
  t.push({ url: 'pitter-preview://0/docs/a.html', doc: { ...DOC, problem: { why: 'denied', path: 'art/i.png' } } })
  fireEvent.click(screen.getByRole('button', { name: 'Allow this folder' }))
  expect(t.fake.browserCalls.at(-1)).toBe('act me-p1 {"do":"docAllow","path":"art/i.png"}')
  t.push({ url: 'pitter-preview://0/docs/a.html', doc: { ...DOC, problem: { why: 'missing', path: 'x.png' } } })
  expect(screen.getByRole('status').textContent).toBe('x.png does not exist.')
  expect(screen.queryByRole('button', { name: 'Allow this folder' })).toBeNull()
})

test('파일을 끄는 동안 받는 칸이 뜨고, 놓으면 미리 본다', async () => {
  const t = await rig()
  const data = (path: string) => ({
    dataTransfer: { getData: (k: string) => (k === FILE_DRAG ? JSON.stringify({ ...DOC, path }) : '') },
  })
  const zone = () => screen.queryByText('Drop to preview this file')
  fireEvent.dragStart(document.body, data('src/a.ts'))
  await settle()
  expect(zone()).toBeNull()
  fireEvent.dragStart(document.body, data('docs/a.html'))
  await settle()
  expect(zone()).not.toBeNull()
  fireEvent.dragEnd(document.body)
  expect(zone()).toBeNull()
  fireEvent.dragStart(document.body, data('docs/a.html'))
  await settle()
  fireEvent.drop(zone()!, data('docs/a.html'))
  await settle()
  expect(t.fake.browserCalls).toContain('open doc docs/a.html')
  expect(zone()).toBeNull()
})

test('폰에 빌려준 탭은 페이지를 놓지 않고, 여기서 보기로 가져온다', async () => {
  const t = await rig()
  t.push({ remote: true })
  await settle()
  expect(bridge.at(-1)).toBe('detach me-p1')
  expect(screen.queryByRole('combobox', { name: 'Address' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'View here' }))
  await settle()
  expect(t.fake.browserCalls).toContain('reclaim me-p1')
  t.push()
  await settle()
  expect(bridge.at(-1)).toBe(PLACED)
})

test('말한 글을 페이지의 입력 칸에 넣고, 고른 칸이 없으면 다시 넣을 수 있게 남긴다', async () => {
  const typed: string[] = []
  let field = false
  window.pitter!.browser!.insertText = async (id, text) => (typed.push(`${id} ${text}`), field)
  const t = await rig()
  t.fake.speech.setup = async () => ({
    enabled: true,
    modelId: 'm',
    models: [{ id: 'm', label: 'Sense', where: 'device', recommended: true, state: 'ready' }],
  })
  t.fake.speech.chunk = async () => ({ text: 'hello' })
  t.fake.speech.finish = async () => ({ text: 'hello there' })
  fireEvent.click(screen.getByRole('button', { name: 'Voice input' }))
  await settle()
  await settle()
  expect(screen.getByRole('status').textContent).toContain('hello')
  fireEvent.click(screen.getByRole('button', { name: 'Finish voice input' }))
  await settle()
  expect(typed).toEqual(['me-p1 hello there'])
  expect(screen.getByRole('status').textContent).toContain('hello there')
  field = true
  fireEvent.click(screen.getByRole('button', { name: 'Insert' }))
  await settle()
  expect(typed).toHaveLength(2)
  expect(screen.queryByRole('status')).toBeNull()
})
