import type { BrowserDownload, BrowserPage } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { DesktopCommand } from '../src/api/client.js'
import { createPitterStore, type BrowserTab } from '../src/api/store.js'
import { BrowserPane } from '../src/browser/BrowserPane.js'
import { NewTabPage } from '../src/browser/NewTabPage.js'
import { I18nProvider } from '../src/i18n/index.js'
import { installBridge, removeBridge } from './browser-bridge.js'
import { connectedHost, fakeClient } from './fake-client.js'

let command: (c: DesktopCommand) => void
beforeEach(() => {
  installBridge()
  window.pitter!.onCommand = (cb) => {
    command = cb
    return () => {}
  }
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
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const settle = (ms = 0) => act(() => new Promise((r) => setTimeout(r, ms)))

async function rig(over: Partial<BrowserPage> = {}) {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const store = createPitterStore(fake.client)
  store.start()
  await settle()
  const push = (o: Partial<BrowserPage> = {}, downloads: BrowserDownload[] = []) =>
    act(() =>
      fake.emit({
        v: 1,
        type: 'browser.changed',
        available: true,
        spaces: [],
        downloads,
        search: 'bing',
        pages: [
          { id: 'me-p1', url: 'https://example.com/a', title: 'Example', loading: false, canGoBack: false, ...o },
        ],
      }),
    )
  push(over)
  render(
    <I18nProvider lang="en">
      <BrowserPane store={store} tab={store.get().tabs[0] as BrowserTab} active />
    </I18nProvider>,
  )
  await settle()
  return { fake, store, push, calls: fake.browserCalls }
}
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const address = () => screen.getByLabelText('Address') as HTMLInputElement

test('goes forward, and stops instead of reloading while loading', async () => {
  const t = await rig()
  expect(button('Forward').disabled).toBe(true)
  t.push({ canGoForward: true, loading: true })
  fireEvent.click(button('Forward'))
  fireEvent.click(button('Stop'))
  expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull()
  expect(t.calls).toEqual(['act me-p1 {"do":"forward"}', 'act me-p1 {"do":"stop"}'])
})

test('find opens with its shortcut, Enter goes next, Shift+Enter previous, and Esc closes it', async () => {
  const t = await rig()
  act(() => command('browser-find'))
  const input = screen.getByLabelText('Find on page')
  expect(document.activeElement).toBe(input)
  fireEvent.change(input, { target: { value: 'sky' } })
  await settle(250)
  expect(screen.getByRole('status').textContent).toBe('1 / 3')
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
  await settle()
  expect(t.calls.map((c) => c.slice('act me-p1 '.length))).toEqual([
    '{"do":"find","text":"sky"}',
    '{"do":"find","text":"sky","next":true,"back":false}',
    '{"do":"find","text":"sky","next":true,"back":true}',
  ])
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByRole('search')).toBeNull()
  expect(t.calls.at(-1)).toBe('act me-p1 {"do":"findEnd"}')
})

test('typing an address offers matches from history', async () => {
  const t = await rig()
  t.fake.visits.push(
    { url: 'https://docs.example/a', title: 'Docs', at: 1, count: 1 },
    { url: 'https://docs.example/b', title: 'Docs two', at: 1, count: 1 },
  )
  const options = () => screen.getAllByRole('option').map((o) => o.textContent)
  fireEvent.change(address(), { target: { value: 'docs' } })
  await settle(120)
  // The top is what Enter does now.
  expect(options()[0]).toBe('docsSearch Bing')
  expect(options()).toHaveLength(3)
  fireEvent.keyDown(address(), { key: 'ArrowUp' })
  expect(screen.getAllByRole('option')[2]!.getAttribute('aria-selected')).toBe('true')
  expect(address().value).toBe('https://docs.example/b')
  fireEvent.keyDown(address(), { key: 'ArrowUp' })
  expect(address().value).toBe('https://docs.example/a')
  // Esc undoes the chosen row, the list, then the typed text.
  fireEvent.keyDown(address(), { key: 'Escape' })
  expect(address().value).toBe('docs')
  fireEvent.keyDown(address(), { key: 'Escape' })
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(address().value).toBe('docs')
  fireEvent.keyDown(address(), { key: 'Escape' })
  expect(address().value).toBe('https://example.com/a')
  fireEvent.change(address(), { target: { value: 'docs' } })
  await settle(120)
  fireEvent.keyDown(address(), { key: 'ArrowDown' })
  fireEvent.submit(address())
  await settle()
  expect(t.calls).toEqual(['navigate me-p1 https://docs.example/a'])
  expect(screen.queryByRole('listbox')).toBeNull()
  // Without a choice, goes with the text as typed.
  fireEvent.change(address(), { target: { value: 'docs' } })
  await settle(120)
  fireEvent.submit(address())
  expect(t.calls.at(-1)).toBe('navigate me-p1 docs')
})

test('typing on fills in the rest of a visited address, and deleting does not fill it in again', async () => {
  const t = await rig()
  t.fake.visits.push({ url: 'https://docs.example/a', title: 'Docs', at: 1, count: 1 })
  const type = (value: string, inputType = 'insertText') => {
    address().setSelectionRange(value.length, value.length)
    fireEvent.input(address(), { target: { value }, inputType })
  }
  const picked = () => address().value.slice(address().selectionStart!, address().selectionEnd!)
  type('do')
  await settle(120)
  expect(address().value).toBe('docs.example')
  expect(picked()).toBe('cs.example')
  // Fills in right away from history already received.
  type('doc')
  expect([address().value, picked()]).toEqual(['docs.example', 's.example'])
  type('doc', 'deleteContentBackward')
  await settle(120)
  expect(address().value).toBe('doc')
  type('docs')
  await settle(120)
  // Moving the cursor to the end makes it typed text.
  address().setSelectionRange(12, 12)
  fireEvent.select(address())
  expect(address().value).toBe('docs.example')
  fireEvent.keyDown(address(), { key: 'Escape' })
  expect(address().value).toBe('docs.example')
  type('docs.example/')
  await settle(120)
  expect(address().value).toBe('docs.example/a')
  fireEvent.submit(address())
  await settle()
  expect(t.calls).toEqual(['navigate me-p1 https://docs.example/a'])
})

test('deletes history right from the list', async () => {
  const t = await rig()
  t.fake.visits.push({ url: 'https://docs.example/a', title: 'Docs', at: 1, count: 1 })
  fireEvent.change(address(), { target: { value: 'docs' } })
  await settle(120)
  fireEvent.keyDown(address(), { key: 'ArrowDown' })
  fireEvent.keyDown(address(), { key: 'Delete', shiftKey: true })
  await settle()
  expect(screen.getAllByRole('option')).toHaveLength(1)
  expect(address().value).toBe('docs')
})

test('the menu changes zoom, screen size, color scheme and search site', async () => {
  const t = await rig({ zoom: 125 })
  fireEvent.click(button('Browser menu'))
  expect(button('125%')).toBeTruthy()
  fireEvent.click(button('Zoom in'))
  fireEvent.change(screen.getByLabelText('Viewport'), { target: { value: 'tablet' } })
  fireEvent.change(screen.getByLabelText('Appearance'), { target: { value: 'dark' } })
  const search = screen.getByLabelText('Search engine') as HTMLSelectElement
  expect(search.value).toBe('bing')
  fireEvent.change(search, { target: { value: 'google' } })
  fireEvent.click(screen.getByRole('menuitem', { name: /Developer tools/ }))
  expect(screen.queryByRole('menu')).toBeNull()
  expect(t.calls).toEqual([
    'act me-p1 {"do":"zoom","to":"in"}',
    'act me-p1 {"do":"view","id":"tablet"}',
    'act me-p1 {"do":"scheme","to":"dark"}',
    'search google',
    'act me-p1 {"do":"devtools"}',
  ])
})

test('opens history, searches it, and deletes one or all', async () => {
  const t = await rig()
  t.fake.visits.push(
    { url: 'https://a.example/', title: 'Alpha', at: Date.now(), count: 1 },
    { url: 'https://b.example/', title: '나', at: 0, count: 1 },
  )
  act(() => command('browser-history'))
  await settle(10)
  fireEvent.click(button('Remove Alpha from history'))
  await settle()
  fireEvent.click(button('Clear all'))
  expect(t.calls).toEqual(['forget https://a.example/'])
  fireEvent.click(button('Really clear all'))
  await settle()
  expect(t.calls.at(-1)).toBe('forget all')
  expect(screen.getByText('No pages visited yet.')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the button appears only with downloaded files, and shows progress and cancel while downloading', async () => {
  const t = await rig()
  expect(screen.queryByRole('button', { name: /ownload/ })).toBeNull()
  t.push({}, [
    { id: 'd1', name: 'old.txt', received: 2000, total: 2000, state: 'done' },
    { id: 'd2', name: 'big.zip', received: 5e6, total: 2e7, state: 'active' },
  ])
  fireEvent.click(button('Downloading 1 files'))
  expect(screen.getByText('5.0 MB / 20.0 MB · 25%')).toBeTruthy()
  fireEvent.click(button('Cancel'))
  fireEvent.click(button('Show in folder'))
  fireEvent.click(button('Remove old.txt from the list'))
  expect(t.calls).toEqual(['download d2 cancel', 'download d1 reveal', 'download d1 clear'])
})

test('reports a blocked new window and opens it', async () => {
  const t = await rig({ blocked: 'https://pop.example/x' })
  expect(screen.getByRole('status').textContent).toContain('pop.example')
  fireEvent.click(button('Open'))
  expect(t.calls).toEqual(['act me-p1 {"do":"popup","open":true}'])
})

test('reopens a dev server that is off every 3 seconds, and only certificates of this computer can be trusted', async () => {
  const t = await rig()
  vi.useFakeTimers()
  t.push({ url: 'http://localhost:5173/', error: { code: -102, text: 'ERR_CONNECTION_REFUSED' } })
  act(() => void vi.advanceTimersByTime(3000))
  expect(t.calls).toEqual(['navigate me-p1 http://localhost:5173/'])
  t.push({ url: 'https://example.com/', error: { code: -102, text: 'ERR_CONNECTION_REFUSED' } })
  act(() => void vi.advanceTimersByTime(9000))
  expect(t.calls).toHaveLength(1)
  expect(screen.queryByRole('button', { name: /trust/ })).toBeNull()
  t.push({ url: 'https://localhost:1/', trustable: true, error: { code: -202, text: 'ERR_CERT_AUTHORITY_INVALID' } })
  fireEvent.click(button(/trust its certificate/))
  expect(t.calls.at(-1)).toBe('act me-p1 {"do":"trust"}')
})

test('answers page dialogs, and Esc also confirms an alert', async () => {
  const t = await rig({ prompt: { id: 'q1', from: 'https://a.example', kind: 'prompt', text: 'Name?', value: 'Kim' } })
  const input = screen.getByLabelText('Name?')
  expect(document.activeElement).toBe(input)
  fireEvent.change(input, { target: { value: 'Park' } })
  fireEvent.click(button('OK'))
  t.push({ prompt: { id: 'q2', from: 'null', kind: 'alert', text: 'Done' } })
  expect(screen.getByRole('group', { name: 'This page says' })).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  t.push({ prompt: { id: 'q3', from: 'https://a.example', kind: 'auth', retry: true } })
  expect(screen.getByRole('alert')).toBeTruthy()
  fireEvent.click(button('Cancel'))
  expect(t.calls.map((c) => c.slice('act me-p1 '.length))).toEqual([
    '{"do":"answer","id":"q1","ok":true,"text":"Park"}',
    '{"do":"answer","id":"q2","ok":true}',
    '{"do":"answer","id":"q3","ok":false}',
  ])
})

test('asks for a permission by its kind, and ignores a press right as it appears', async () => {
  const from = 'https://meet.example'
  const t = await rig({ prompt: { id: 'q1', from, kind: 'permission', what: ['camera', 'microphone'] } })
  const bar = screen.getByRole('group', { name: 'meet.example wants to' })
  expect(bar.textContent).toContain('Use your camera')
  expect(bar.textContent).toContain('Use your microphone')
  expect(document.activeElement).toBe(bar)
  fireEvent.submit(bar)
  fireEvent.click(button('Block'))
  expect(t.calls).toEqual([])
  await settle(600)
  fireEvent.click(button('Allow'))
  t.push({ prompt: { id: 'q2', from, kind: 'permission', what: ['geolocation'] } })
  await settle(600)
  fireEvent.click(button('Block'))
  // Esc refuses only this time.
  t.push({ prompt: { id: 'q3', from, kind: 'permission', what: ['midi'] } })
  fireEvent.keyDown(window, { key: 'Escape' })
  t.push({ prompt: { id: 'q4', from, kind: 'app', scheme: 'zoommtg', app: 'zoom.us' } })
  expect(screen.getByText('Open zoom.us?')).toBeTruthy()
  await settle(600)
  fireEvent.click(screen.getByLabelText('Always allow meet.example to open zoommtg links'))
  fireEvent.click(button('Open'))
  expect(t.calls.map((c) => c.slice('act me-p1 '.length))).toEqual([
    '{"do":"answer","id":"q1","ok":true,"always":true}',
    '{"do":"answer","id":"q2","ok":false,"always":true}',
    '{"do":"answer","id":"q3","ok":false}',
    '{"do":"answer","id":"q4","ok":true,"always":true}',
  ])
})

test('a new tab shows the PR of the branch and linked issues, and the same PR only once', async () => {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const url = 'https://github.com/a/b/pull/7'
  const host = connectedHost()
  const wt = { id: 'w1', branch: 'feat/x', isMain: false, displayName: 'x', terminals: [] }
  const links = [
    { kind: 'pr' as const, key: '#7', url, title: 'Old title' },
    { kind: 'issue' as const, key: 'ENG-3', url: 'https://linear.app/a/issue/ENG-3', title: 'To do' },
  ]
  const store = createPitterStore({
    ...fake.client,
    review: {
      ...fake.client.review,
      status: async () => ({
        repo: null,
        branch: 'feat/x',
        base: null,
        block: null,
        lookup: 'found',
        pr: { number: 7, title: 'Fix', url, state: 'open', checks: 'success' },
      }),
    },
  })
  vi.spyOn(store, 'get').mockReturnValue({
    ...store.get(),
    selectedWorktree: { hostId: host.id, worktreeId: 'w1' },
    trees: { [host.id]: [{ id: 'r1', name: 'r', worktrees: [{ ...wt, links }] }] },
  })
  const opened: string[] = []
  render(
    <I18nProvider lang="en">
      <NewTabPage store={store} onOpen={(u) => opened.push(u)} />
    </I18nProvider>,
  )
  await settle()
  const rows = screen.getByRole('region', { name: 'Linked work' })
  expect([...rows.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Fix#7 · Open', 'To doENG-3'])
  fireEvent.click(rows.querySelectorAll('button')[1]!)
  expect(opened).toEqual(['https://linear.app/a/issue/ENG-3'])
})

test('a new tab shows servers of the other viewed device first, and opens on the device of the chosen row', async () => {
  const hosts = [connectedHost(), connectedHost({ id: 'h2', name: 'Studio', isLocal: false })]
  const fake = fakeClient({ hosts })
  const at = { port: 3000, url: 'http://localhost:3000', kind: 'workspace' as const }
  fake.client.machine.ports = async (h) => ({
    ports:
      h === 'h2'
        ? [
            { ...at, id: 'a', process: 'node', owner: { worktreeId: 'w', name: 'main' } },
            { ...at, id: 'b', process: 'node', owner: { worktreeId: 'w', name: 'main' } },
            { ...at, id: 'c', port: 22, kind: 'external', process: 'sshd' },
          ]
        : [{ ...at, id: 'd' }],
  })
  fake.client.browser.servers = async () => [{ port: 3000, url: 'http://localhost:3000/', title: 'My app' }]
  const store = createPitterStore(fake.client)
  store.start()
  await settle()
  store.selectWorktree({ hostId: 'h2', worktreeId: 'w' })
  const opened: string[] = []
  render(
    <I18nProvider lang="en">
      <NewTabPage store={store} onOpen={(u, h) => opened.push(`${u} ${h}`)} />
    </I18nProvider>,
  )
  await settle()
  const rows = [...screen.getByRole('region', { name: 'Running servers' }).querySelectorAll('button')]
  expect(rows.map((b) => b.textContent)).toEqual(['nodelocalhost:3000 · main · Studio', 'My applocalhost:3000'])
  for (const r of rows) fireEvent.click(r)
  expect(opened).toEqual(['http://localhost:3000/ h2', 'http://localhost:3000/ h1'])
})

test('when a found address is already open, Tab and Enter go to that tab', async () => {
  const t = await rig()
  t.fake.visits.push({ url: 'https://b.example/', title: 'Second', at: 1, count: 1 })
  act(() =>
    t.fake.emit({
      v: 1,
      type: 'browser.changed',
      available: true,
      spaces: [],
      pages: [
        { id: 'me-p1', url: 'https://example.com/a', title: 'Example', loading: false, canGoBack: false },
        { id: 'me-p2', url: 'https://b.example/', title: 'Second', loading: false, canGoBack: false },
      ],
    }),
  )
  fireEvent.focus(address())
  fireEvent.change(address(), { target: { value: 'Second' } })
  await settle(150)
  fireEvent.keyDown(address(), { key: 'ArrowDown' })
  fireEvent.keyDown(address(), { key: 'Tab' })
  fireEvent.submit(address())
  expect(t.store.get().activeTabId).toBe('browser-me-p2')
  expect(t.calls).toEqual([])
})

test('an empty new tab shows running servers and frequently visited places', async () => {
  const t = await rig()
  t.fake.visits.push({ url: 'https://b.example/', title: 'Second', at: 1, count: 3 })
  t.push({ url: 'about:blank', title: '' })
  await settle()
  fireEvent.click(button('Second'))
  await settle()
  expect(t.calls).toEqual(['navigate me-p1 https://b.example/'])
  fireEvent.click(button(/Second.+/))
  await settle()
  expect(t.calls.at(-1)).toBe('forget https://b.example/')
})

test('moves, undocks and closes the docked developer tools', async () => {
  const t = await rig({ devtools: true })
  const grip = screen.getByRole('separator', { name: 'Developer tools size' })
  expect(grip.getAttribute('aria-valuenow')).toBe('40')
  fireEvent.keyDown(grip, { key: 'ArrowUp' })
  expect(grip.getAttribute('aria-valuenow')).toBe('42')
  fireEvent.click(button('Dock to right'))
  expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe('45')
  fireEvent.click(button('Open in separate window'))
  fireEvent.click(button('Close developer tools'))
  expect(t.calls).toEqual(['act me-p1 {"do":"devtools","to":"window"}', 'act me-p1 {"do":"devtools","to":"close"}'])
  t.push({})
  expect(screen.queryByRole('separator')).toBeNull()
})

test('changing the profile from the menu asks once more, and the manager creates and deletes profiles', async () => {
  const t = await rig()
  act(() =>
    t.fake.emit({
      v: 1,
      type: 'browser.changed',
      available: true,
      spaces: [],
      profiles: [{ id: 'w', name: 'Work' }],
      pages: [{ id: 'me-p1', url: 'https://example.com/a', title: 'Example', loading: false, canGoBack: false }],
    }),
  )
  fireEvent.click(button('Browser menu'))
  fireEvent.change(screen.getByLabelText('Profile'), { target: { value: 'w' } })
  expect(t.calls).toEqual([])
  fireEvent.click(screen.getByRole('menuitem', { name: 'Switch profile' }))
  expect(t.calls).toEqual(['switch me-p1 w'])
  fireEvent.click(button('Browser menu'))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Manage profiles…' }))
  fireEvent.change(screen.getByLabelText('New profile name'), { target: { value: ' Fresh ' } })
  fireEvent.click(button('Create'))
  const name = screen.getByLabelText('Name of Work')
  fireEvent.change(name, { target: { value: 'Office' } })
  fireEvent.blur(name)
  fireEvent.click(button('Delete Work'))
  fireEvent.click(button('Really delete Work'))
  fireEvent.change(screen.getByLabelText('Separate profiles'), { target: { value: 'project' } })
  await settle()
  expect(t.calls.slice(1)).toEqual([
    'create profile Fresh',
    'rename profile w Office',
    'delete profile w',
    'prefs {"scope":"project"}',
  ])
})

test('shows a bar while waiting for a passkey, and a closed bar appears again for the next request', async () => {
  const from = 'https://id.example'
  const t = await rig({ passkey: { id: 'k1', from } })
  expect(screen.getByText('id.example is waiting for a passkey')).toBeTruthy()
  fireEvent.click(button('Open in default browser'))
  fireEvent.click(button('Cancel passkey'))
  fireEvent.click(button('Dismiss'))
  expect(screen.queryByText('id.example is waiting for a passkey')).toBeNull()
  t.push({ passkey: { id: 'k2', from } })
  expect(screen.getByText('id.example is waiting for a passkey')).toBeTruthy()
  expect(t.calls.map((c) => c.slice('act me-p1 '.length))).toEqual([
    '{"do":"passkey","id":"k1","to":"open"}',
    '{"do":"passkey","id":"k1","to":"cancel"}',
  ])
})

test('the pressed security key account is chosen, and Esc cancels', async () => {
  const accounts = [{ name: 'Ann', detail: 'a@example.com' }, { name: 'Bob' }]
  const ask = { from: 'https://id.example', kind: 'account' as const, site: 'example', accounts }
  const t = await rig({ prompt: { id: 'q1', ...ask } })
  fireEvent.click(button('Bob'))
  t.push({ prompt: { id: 'q2', ...ask } })
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(t.calls.map((c) => c.slice('act me-p1 '.length))).toEqual([
    '{"do":"answer","id":"q1","ok":true,"text":"1"}',
    '{"do":"answer","id":"q2","ok":false}',
  ])
})
