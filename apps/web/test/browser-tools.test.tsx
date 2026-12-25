import type { BrowserDownload, BrowserPage } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import type { DesktopCommand } from '../src/api/client.js'
import { createPitterStore, type BrowserTab } from '../src/api/store.js'
import { BrowserPane } from '../src/browser/BrowserPane.js'
import { NewTabPage } from '../src/browser/NewTabPage.js'
import { ImportDialog } from '../src/browser/ImportDialog.js'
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
        pages: [{ id: 'me-p1', url: 'https://example.com/a', title: '예시', loading: false, canGoBack: false, ...o }],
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

test('앞으로 가고, 읽는 동안에는 새로고침 대신 멈춘다', async () => {
  const t = await rig()
  expect(button('Forward').disabled).toBe(true)
  t.push({ canGoForward: true, loading: true })
  fireEvent.click(button('Forward'))
  fireEvent.click(button('Stop'))
  expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull()
  expect(t.calls).toEqual(['act me-p1 {"do":"forward"}', 'act me-p1 {"do":"stop"}'])
})

test('찾기는 단축키로 열리고, Enter로 다음, Shift+Enter로 이전, Esc로 닫힌다', async () => {
  const t = await rig()
  act(() => command('browser-find'))
  const input = screen.getByLabelText('Find on page')
  expect(document.activeElement).toBe(input)
  fireEvent.change(input, { target: { value: '하늘' } })
  await settle(250)
  expect(screen.getByRole('status').textContent).toBe('1 / 3')
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
  await settle()
  expect(t.calls.map((c) => c.slice('act me-p1 '.length))).toEqual([
    '{"do":"find","text":"하늘"}',
    '{"do":"find","text":"하늘","next":true,"back":false}',
    '{"do":"find","text":"하늘","next":true,"back":true}',
  ])
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByRole('search')).toBeNull()
  expect(t.calls.at(-1)).toBe('act me-p1 {"do":"findEnd"}')
})

test('주소를 적으면 방문 기록에서 고를 수 있다', async () => {
  const t = await rig()
  t.fake.visits.push(
    { url: 'https://docs.example/a', title: '문서', at: 1, count: 1 },
    { url: 'https://docs.example/b', title: '문서 둘', at: 1, count: 1 },
  )
  const options = () => screen.getAllByRole('option').map((o) => o.textContent)
  fireEvent.change(address(), { target: { value: 'docs' } })
  await settle(120)
  // 맨 위는 지금 Enter를 누르면 할 일이다.
  expect(options()[0]).toBe('docsSearch Bing')
  expect(options()).toHaveLength(3)
  fireEvent.keyDown(address(), { key: 'ArrowUp' })
  expect(screen.getAllByRole('option')[2]!.getAttribute('aria-selected')).toBe('true')
  expect(address().value).toBe('https://docs.example/b')
  fireEvent.keyDown(address(), { key: 'ArrowUp' })
  expect(address().value).toBe('https://docs.example/a')
  // Esc는 고른 줄, 목록, 적던 글 순서로 되돌린다.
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
  // 고르지 않으면 적은 글 그대로 간다.
  fireEvent.change(address(), { target: { value: 'docs' } })
  await settle(120)
  fireEvent.submit(address())
  expect(t.calls.at(-1)).toBe('navigate me-p1 docs')
})

test('이어서 적으면 방문한 주소의 나머지를 채우고, 지우면 다시 채우지 않는다', async () => {
  const t = await rig()
  t.fake.visits.push({ url: 'https://docs.example/a', title: '문서', at: 1, count: 1 })
  const type = (value: string, inputType = 'insertText') => {
    address().setSelectionRange(value.length, value.length)
    fireEvent.input(address(), { target: { value }, inputType })
  }
  const picked = () => address().value.slice(address().selectionStart!, address().selectionEnd!)
  type('do')
  await settle(120)
  expect(address().value).toBe('docs.example')
  expect(picked()).toBe('cs.example')
  // 이미 받은 기록으로 바로 채운다.
  type('doc')
  expect([address().value, picked()]).toEqual(['docs.example', 's.example'])
  type('doc', 'deleteContentBackward')
  await settle(120)
  expect(address().value).toBe('doc')
  type('docs')
  await settle(120)
  // 커서를 끝으로 옮기면 적은 글이 된다.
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

test('목록에서 방문 기록을 바로 지운다', async () => {
  const t = await rig()
  t.fake.visits.push({ url: 'https://docs.example/a', title: '문서', at: 1, count: 1 })
  fireEvent.change(address(), { target: { value: 'docs' } })
  await settle(120)
  fireEvent.keyDown(address(), { key: 'ArrowDown' })
  fireEvent.keyDown(address(), { key: 'Delete', shiftKey: true })
  await settle()
  expect(screen.getAllByRole('option')).toHaveLength(1)
  expect(address().value).toBe('docs')
})

test('메뉴에서 확대, 화면 크기, 색 구성, 검색 사이트를 바꾼다', async () => {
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

test('방문 기록을 열어 찾고, 하나 또는 모두 지운다', async () => {
  const t = await rig()
  t.fake.visits.push(
    { url: 'https://a.example/', title: '가', at: Date.now(), count: 1 },
    { url: 'https://b.example/', title: '나', at: 0, count: 1 },
  )
  act(() => command('browser-history'))
  await settle(10)
  fireEvent.click(button('Remove 가 from history'))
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

test('받은 파일이 있을 때만 단추가 보이고, 받는 중에는 진행률과 취소를 보인다', async () => {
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

test('막은 새 창을 알리고 연다', async () => {
  const t = await rig({ blocked: 'https://pop.example/x' })
  expect(screen.getByRole('status').textContent).toContain('pop.example')
  fireEvent.click(button('Open'))
  expect(t.calls).toEqual(['act me-p1 {"do":"popup","open":true}'])
})

test('꺼진 개발 서버는 3초마다 다시 열고, 인증서는 이 컴퓨터의 것만 믿을 수 있다', async () => {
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

test('페이지의 창에 답하고, 알림은 Esc로도 확인이 된다', async () => {
  const t = await rig({ prompt: { id: 'q1', from: 'https://a.example', kind: 'prompt', text: '이름?', value: '김' } })
  const input = screen.getByLabelText('이름?')
  expect(document.activeElement).toBe(input)
  fireEvent.change(input, { target: { value: '박' } })
  fireEvent.click(button('OK'))
  t.push({ prompt: { id: 'q2', from: 'null', kind: 'alert', text: '끝' } })
  expect(screen.getByRole('group', { name: 'This page says' })).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  t.push({ prompt: { id: 'q3', from: 'https://a.example', kind: 'auth', retry: true } })
  expect(screen.getByRole('alert')).toBeTruthy()
  fireEvent.click(button('Cancel'))
  expect(t.calls.map((c) => c.slice('act me-p1 '.length))).toEqual([
    '{"do":"answer","id":"q1","ok":true,"text":"박"}',
    '{"do":"answer","id":"q2","ok":true}',
    '{"do":"answer","id":"q3","ok":false}',
  ])
})

test('권한은 종류를 밝혀 묻고, 뜨자마자 누른 것은 받지 않는다', async () => {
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
  // Esc는 이번만 거절한다.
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

test('새 탭은 브랜치의 PR과 연결한 이슈를 보이고, 같은 PR은 한 번만 보인다', async () => {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const url = 'https://github.com/a/b/pull/7'
  const host = connectedHost()
  const wt = { id: 'w1', branch: 'feat/x', isMain: false, displayName: 'x', terminals: [] }
  const links = [
    { kind: 'pr' as const, key: '#7', url, title: '옛 제목' },
    { kind: 'issue' as const, key: 'ENG-3', url: 'https://linear.app/a/issue/ENG-3', title: '할 일' },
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
        pr: { number: 7, title: '고침', url, state: 'open', checks: 'success' },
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
  expect([...rows.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['고침#7 · Open', '할 일ENG-3'])
  fireEvent.click(rows.querySelectorAll('button')[1]!)
  expect(opened).toEqual(['https://linear.app/a/issue/ENG-3'])
})

test('새 탭은 보고 있는 다른 기기의 서버를 먼저 보이고, 고른 줄의 기기에서 연다', async () => {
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
  fake.client.browser.servers = async () => [{ port: 3000, url: 'http://localhost:3000/', title: '내 앱' }]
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
  expect(rows.map((b) => b.textContent)).toEqual(['nodelocalhost:3000 · main · Studio', '내 앱localhost:3000'])
  for (const r of rows) fireEvent.click(r)
  expect(opened).toEqual(['http://localhost:3000/ h2', 'http://localhost:3000/ h1'])
})

test('찾은 주소가 이미 열려 있으면 Tab과 Enter로 그 탭에 간다', async () => {
  const t = await rig()
  t.fake.visits.push({ url: 'https://b.example/', title: '둘째', at: 1, count: 1 })
  act(() =>
    t.fake.emit({
      v: 1,
      type: 'browser.changed',
      available: true,
      spaces: [],
      pages: [
        { id: 'me-p1', url: 'https://example.com/a', title: '예시', loading: false, canGoBack: false },
        { id: 'me-p2', url: 'https://b.example/', title: '둘째', loading: false, canGoBack: false },
      ],
    }),
  )
  fireEvent.focus(address())
  fireEvent.change(address(), { target: { value: '둘째' } })
  await settle(150)
  fireEvent.keyDown(address(), { key: 'ArrowDown' })
  fireEvent.keyDown(address(), { key: 'Tab' })
  fireEvent.submit(address())
  expect(t.store.get().activeTabId).toBe('browser-me-p2')
  expect(t.calls).toEqual([])
})

test('빈 새 탭은 실행 중인 서버와 자주 가는 곳을 보인다', async () => {
  const t = await rig()
  t.fake.visits.push({ url: 'https://b.example/', title: '둘째', at: 1, count: 3 })
  t.push({ url: 'about:blank', title: '' })
  await settle()
  fireEvent.click(button('둘째'))
  await settle()
  expect(t.calls).toEqual(['navigate me-p1 https://b.example/'])
  fireEvent.click(button(/둘째.+/))
  await settle()
  expect(t.calls.at(-1)).toBe('forget https://b.example/')
})

test('붙인 개발자 도구의 자리를 바꾸고, 떼고, 닫는다', async () => {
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

test('메뉴에서 프로필을 바꾸면 한 번 더 묻고, 관리 창에서 만들고 지운다', async () => {
  const t = await rig()
  act(() =>
    t.fake.emit({
      v: 1,
      type: 'browser.changed',
      available: true,
      spaces: [],
      profiles: [{ id: 'w', name: '일' }],
      pages: [{ id: 'me-p1', url: 'https://example.com/a', title: '예시', loading: false, canGoBack: false }],
    }),
  )
  fireEvent.click(button('Browser menu'))
  fireEvent.change(screen.getByLabelText('Profile'), { target: { value: 'w' } })
  expect(t.calls).toEqual([])
  fireEvent.click(screen.getByRole('menuitem', { name: 'Switch profile' }))
  expect(t.calls).toEqual(['switch me-p1 w'])
  fireEvent.click(button('Browser menu'))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Manage profiles…' }))
  fireEvent.change(screen.getByLabelText('New profile name'), { target: { value: ' 새것 ' } })
  fireEvent.click(button('Create'))
  const name = screen.getByLabelText('Name of 일')
  fireEvent.change(name, { target: { value: '업무' } })
  fireEvent.blur(name)
  fireEvent.click(button('Delete 일'))
  fireEvent.click(button('Really delete 일'))
  fireEvent.change(screen.getByLabelText('Separate profiles'), { target: { value: 'project' } })
  await settle()
  expect(t.calls.slice(1)).toEqual([
    'create profile 새것',
    'rename profile w 업무',
    'delete profile w',
    'prefs {"scope":"project"}',
  ])
})

test('다른 브라우저에서 고른 사이트의 쿠키와 방문 기록을 가져온다', async () => {
  const { browserCalls, client } = fakeClient()
  render(
    <I18nProvider lang="en">
      <ImportDialog api={client.browser} profiles={[{ id: 'w', name: '일' }]} into="w" onClose={() => {}} />
    </I18nProvider>,
  )
  fireEvent.change(await screen.findByLabelText('Profile in that browser'), { target: { value: 'Profile 1' } })
  fireEvent.change(screen.getByLabelText('Sites to import cookies for'), { target: { value: 'some' } })
  const go = screen.getByRole('button', { name: 'Import' })
  expect(go).toHaveProperty('disabled', true)
  fireEvent.change(await screen.findByLabelText('Find a site'), { target: { value: 'git' } })
  expect(screen.queryByLabelText('linear.app')).toBeNull()
  fireEvent.click(screen.getByLabelText('github.com'))
  fireEvent.click(go)
  await screen.findByText('Imported 7 cookies. 1 could not be moved and were left out. 2 could not be decrypted.')
  screen.getByText('History: That browser is using its data. Quit it and try again.')
  expect(browserCalls).toEqual([
    'import {"source":"chrome","profile":"Profile 1","into":"w","cookies":true,"history":true,"sites":["github.com"]}',
  ])
  // Safari는 막힌 까닭과 할 일을 알린다.
  fireEvent.change(screen.getByLabelText('Browser'), { target: { value: 'safari' } })
  fireEvent.change(screen.getByLabelText('Sites to import cookies for'), { target: { value: 'some' } })
  await screen.findByText(/Full Disk Access/)
  fireEvent.change(screen.getByLabelText('Cookie file (JSON)…'), {
    target: { files: [{ text: async () => '[1]' }] },
  })
  await screen.findByText('Imported 1 cookies.')
  expect(browserCalls.at(-1)).toBe('import file [1] w')
})

test('확장 프로그램만 골라 가져오고, 추가한 것과 뺀 이유를 보인다', async () => {
  const { browserCalls, client } = fakeClient()
  const acts: unknown[] = []
  const extensions = {
    act: async (a: { do: string }) => {
      if (a.do === 'list') return { on: false, extensions: [] }
      acts.push(a)
      return { ok: true, installed: ['가'], already: 2, skipped: [{ id: 'b', name: '나', reason: '옛 형식' }] }
    },
    onNews: () => () => {},
  }
  window.pitter = { extensions } as unknown as NonNullable<typeof window.pitter>
  onTestFinished(() => void delete window.pitter)
  render(
    <I18nProvider lang="en">
      <ImportDialog api={client.browser} profiles={[{ id: 'w', name: '일' }]} into="w" onClose={() => {}} />
    </I18nProvider>,
  )
  fireEvent.click(await screen.findByLabelText('Extensions'))
  // 확장을 쓰지 않던 프로필이면 자료가 디스크에 남는다고 알린다.
  screen.getByText(/kept on this Mac without encryption/)
  fireEvent.click(screen.getByLabelText('History'))
  fireEvent.click(screen.getByLabelText('Cookies and sign-ins'))
  fireEvent.click(screen.getByRole('button', { name: 'Import' }))
  await screen.findByText('Added extensions: 가. 2 already added.')
  screen.getByText('나: 옛 형식')
  expect(acts).toEqual([{ do: 'import', profile: 'w', source: 'chrome', from: 'Default' }])
  expect(browserCalls).toEqual([])
  fireEvent.change(screen.getByLabelText('Browser'), { target: { value: 'safari' } })
  expect(screen.queryByLabelText('Extensions')).toBeNull()
})

test('패스키를 기다리면 띠로 알리고, 닫은 띠는 다음 요청에 다시 뜬다', async () => {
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

test('보안 키의 계정은 누른 것을 고르고, Esc는 취소한다', async () => {
  const accounts = [{ name: '가나', detail: 'a@example.com' }, { name: '다라' }]
  const ask = { from: 'https://id.example', kind: 'account' as const, site: 'example', accounts }
  const t = await rig({ prompt: { id: 'q1', ...ask } })
  fireEvent.click(button('다라'))
  t.push({ prompt: { id: 'q2', ...ask } })
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(t.calls.map((c) => c.slice('act me-p1 '.length))).toEqual([
    '{"do":"answer","id":"q1","ok":true,"text":"1"}',
    '{"do":"answer","id":"q2","ok":false}',
  ])
})
