import type { BrowserSpaceView } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

let sw: EventTarget
beforeEach(() => {
  sw = new EventTarget()
  Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true })
})
afterEach(() => {
  delete (navigator as { serviceWorker?: unknown }).serviceWorker
  history.replaceState(null, '', '/')
})
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const space = (id: string, over: Partial<BrowserSpaceView> = {}): BrowserSpaceView => ({
  id,
  name: `공간 ${id}`,
  state: 'waiting',
  running: false,
  ask: { id: 'a', kind: 'handoff', reason: 'x' },
  pages: [],
  ...over,
})

async function rig() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="ko">
      <MobileApp
        store={store}
        who={undefined}
        lang="ko"
        onLang={vi.fn()}
        renderTab={(t) => <p>본문 {t.kind === 'space' || t.kind === 'agent' ? t.title : ''}</p>}
      />
    </I18nProvider>,
  )
  await flush()
  const push = (...spaces: BrowserSpaceView[]) =>
    act(() => fake.emit({ v: 1, type: 'browser.changed', available: true, pages: [], spaces }))
  return { fake, store, push }
}
const fromAlert = (id: string) =>
  act(() => void sw.dispatchEvent(new MessageEvent('message', { data: { type: 'open-space', space: id } })))

test('목록이 온 뒤 공간을 열고 주소의 space를 지운다', async () => {
  history.replaceState(null, '', '/?mock=1&space=sp_b')
  const { push } = await rig()
  expect(location.search).toBe('?mock=1')
  expect(screen.queryByText(/본문/)).toBeNull()
  push(space('sp_a'), space('sp_b'))
  expect(screen.getByText('본문 공간 sp_b')).toBeTruthy()
})

test('끝난 공간이면 열지 않고, 나중에 같은 화면이 저절로 바뀌지도 않는다', async () => {
  history.replaceState(null, '', '/?space=sp_b')
  const { push } = await rig()
  push(space('sp_a'))
  push(space('sp_a'), space('sp_b'))
  expect(screen.queryByText(/본문/)).toBeNull()
  expect(screen.getByRole('heading', { name: 'Bots' })).toBeTruthy()
})

test('열린 창에서 알림을 누르면 그 공간으로 간다', async () => {
  const { push } = await rig()
  push(space('sp_a'))
  fromAlert('sp_a')
  expect(screen.getByText('본문 공간 sp_a')).toBeTruthy()
  // 자던 폰은 목록보다 알림이 먼저 온다.
  fromAlert('sp_c')
  push(space('sp_a'), space('sp_c'))
  expect(screen.getByText('본문 공간 sp_c')).toBeTruthy()
})

test('공간은 Spaces에만 보이고 누르면 연다', async () => {
  const { push } = await rig()
  push(space('sp_run', { state: 'agent', running: true }), space('sp_ask'))
  // Bots에는 팀과 Bot만 있다.
  expect(screen.queryByRole('group', { name: '브라우저 공간' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '스페이스' }))
  const rows = () =>
    within(screen.getByRole('group', { name: '브라우저 공간' }))
      .getAllByRole('button')
      .map((b) => b.textContent)
  expect(rows()[0]).toMatch(/sp_run/)
  expect(screen.getByText('도움 필요 · 1')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /sp_ask/ }))
  expect(screen.getByText('본문 공간 sp_ask')).toBeTruthy()
})

const chats = (...ids: string[]) => ({
  v: 1 as const,
  type: 'agents.changed' as const,
  hostId: 'h1',
  sessions: ids.map((sessionId) => summary({ sessionId, title: `채팅 ${sessionId}` })),
  available: [],
})
const fromChatAlert = (sessionId: string) =>
  act(
    () =>
      void sw.dispatchEvent(
        new MessageEvent('message', { data: { type: 'open-chat', chat: { hostId: 'h1', sessionId } } }),
      ),
  )

test('앱 조작 알림은 그 채팅을 연다(꺼져 있었을 때)', async () => {
  history.replaceState(null, '', '/?mock=1&chatHost=h1&chat=s2')
  const { fake } = await rig()
  expect(location.search).toBe('?mock=1')
  act(() => fake.emit(chats('s1', 's2')))
  expect(screen.getByText('본문 채팅 s2')).toBeTruthy()
})

test('앱 조작 알림은 그 채팅을 연다(열려 있었을 때). 닫힌 채팅은 열지 않는다', async () => {
  const { fake } = await rig()
  act(() => fake.emit(chats('s1')))
  fromChatAlert('s1')
  expect(screen.getByText('본문 채팅 s1')).toBeTruthy()
  fromChatAlert('s9')
  act(() => fake.emit(chats('s1', 's3')))
  act(() => fake.emit(chats('s1', 's3', 's9')))
  expect(screen.queryByText('본문 채팅 s9')).toBeNull()
})
