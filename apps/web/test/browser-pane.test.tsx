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
        pages: [
          { id: 'me-p1', url: 'https://example.com/a', title: 'Example', loading: false, canGoBack: false, ...o },
        ],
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

test('only the visible tab places its page, and hiding or removing it detaches the page', async () => {
  const t = await rig()
  expect(bridge.at(-1)).toBe(PLACED)
  t.show(false)
  expect(bridge.at(-1)).toBe('detach me-p1')
  t.show(true)
  expect(bridge.at(-1)).toBe(PLACED)
  t.unmount()
  expect(bridge.at(-1)).toBe('detach me-p1')
})

test('switches to a still image when a menu overlaps, and restores the page when it closes', async () => {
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

test('leaves the page for a menu that does not overlap, and always covers it for dialogs', async () => {
  const t = await rig()
  rects.set('menu', [900, 100, 200, 200])
  t.show(true, <div role="menu" data-rect="menu" />)
  await settle()
  expect(bridge.at(-1)).toBe(PLACED)
  t.show(true, <div role="dialog" />)
  await settle()
  expect(bridge.at(-1)).toBe('detach me-p1')
})

test('typing an address and Enter navigates, and back and reload are sent', async () => {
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

test('typed text survives a page change while editing the address, and Esc reverts it', async () => {
  const t = await rig()
  fireEvent.change(address(), { target: { value: 'exam' } })
  t.push({ url: 'https://example.com/b' })
  expect(address().value).toBe('exam')
  fireEvent.keyDown(address(), { key: 'Escape' })
  // At first only the list closes.
  expect(address().value).toBe('exam')
  fireEvent.keyDown(address(), { key: 'Escape' })
  expect(address().value).toBe('https://example.com/b')
})

test('shows the reason for a blocked address below the address bar', async () => {
  const t = await rig()
  t.fake.browserFail.error = new ApiFailure({ code: 'blocked_url', message: 'server text' })
  fireEvent.change(address(), { target: { value: 'localhost:47800' } })
  fireEvent.submit(address())
  await settle()
  expect(screen.getByRole('alert').textContent).toMatch(/Pitter/)
  expect(address().value).toBe('localhost:47800')
  expect(t.store.get().notices).toEqual([])
})

test('detaches a page that could not open and shows the reason and a retry', async () => {
  const t = await rig({ error: { code: -105, text: 'ERR_NAME_NOT_RESOLVED' } })
  expect(bridge.some((c) => c.startsWith('place'))).toBe(false)
  expect(screen.getByText(/ERR_NAME_NOT_RESOLVED/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(t.fake.browserCalls).toEqual(['navigate me-p1 https://example.com/a'])
})

test('an empty new tab shows only guidance and focuses the address field', async () => {
  await rig({ url: 'about:blank', title: '' })
  expect(bridge.some((c) => c.startsWith('place'))).toBe(false)
  expect(address().value).toBe('')
  expect(document.activeElement).toBe(address())
  expect(screen.getByText(/sign-ins/i)).toBeTruthy()
})

test('a new window opened with an empty address (login popup) shows its page', async () => {
  await rig({ url: 'about:blank', openerId: 'me-p9' })
  expect(bridge.at(-1)).toBe(PLACED)
})

test('opens a sleeping tab once when it is viewed', async () => {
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

test('says so when localhost of this Mac was opened while viewing a worktree on another device, and can reopen it on that device', async () => {
  const t = await rig({ url: 'http://localhost:5173/' }, { remoteWorktree: true })
  fireEvent.click(within(screen.getByRole('note')).getByRole('button', { name: 'Open on Studio' }))
  expect(t.fake.browserCalls).toEqual(['act me-p1 {"do":"via","host":"h2"}'])
  t.push({ url: 'https://example.com/' })
  expect(screen.queryByRole('note')).toBeNull()
})

test('a tab opened on a device shows the device name and can be moved to this Mac', async () => {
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

test('the address bar also sends the device of the worktree being viewed', async () => {
  const t = await rig({}, { remoteWorktree: true })
  fireEvent.change(address(), { target: { value: 'localhost:3000' } })
  fireEvent.submit(address().closest('form')!)
  await settle()
  expect(t.fake.browserCalls).toEqual(['navigate me-p1 localhost:3000 on h2'])
})

test('a half-typed address returns to the current page address on losing focus', async () => {
  await rig()
  fireEvent.change(address(), { target: { value: 'bank.example' } })
  fireEvent.blur(address())
  expect(address().value).toBe('https://example.com/a')
})

test('⌘R reloads only the browser tab being viewed, or the Pitter screen for other tabs', async () => {
  const t = await rig()
  const app = vi.fn()
  reloadActive(t.store, app)
  expect(t.fake.browserCalls).toEqual(['reload me-p1'])
  // A page that could not open goes to its address again.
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

test('when saved logins cannot be used yet, gives the reason and what to do', async () => {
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
test('a preview tab shows the file path, and files outside the folder are read again once allowed', async () => {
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

test('a drop area appears while dragging a file, and dropping previews it', async () => {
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

test('a tab lent to a phone does not place its page, and View here takes it back', async () => {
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

test('puts dictated text into the page input, and keeps it for another try when no field is selected', async () => {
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
