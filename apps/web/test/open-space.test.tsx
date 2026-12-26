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
  name: `Space ${id}`,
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
        renderTab={(t) => <p>Body {t.kind === 'space' || t.kind === 'agent' ? t.title : ''}</p>}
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

test('opens the space after the list arrives and removes space from the address', async () => {
  history.replaceState(null, '', '/?mock=1&space=sp_b')
  const { push } = await rig()
  expect(location.search).toBe('?mock=1')
  expect(screen.queryByText(/본문/)).toBeNull()
  push(space('sp_a'), space('sp_b'))
  expect(screen.getByText('Body Space sp_b')).toBeTruthy()
})

test('does not open a finished space, and the screen does not change by itself later', async () => {
  history.replaceState(null, '', '/?space=sp_b')
  const { push } = await rig()
  push(space('sp_a'))
  push(space('sp_a'), space('sp_b'))
  expect(screen.queryByText(/본문/)).toBeNull()
  expect(screen.getByRole('heading', { name: 'Bots' })).toBeTruthy()
})

test('pressing a notification in an open window goes to that space', async () => {
  const { push } = await rig()
  push(space('sp_a'))
  fromAlert('sp_a')
  expect(screen.getByText('Body Space sp_a')).toBeTruthy()
  // On a phone that was asleep, the notification arrives before the list.
  fromAlert('sp_c')
  push(space('sp_a'), space('sp_c'))
  expect(screen.getByText('Body Space sp_c')).toBeTruthy()
})

test('spaces appear only under Spaces, and pressing one opens it', async () => {
  const { push } = await rig()
  push(space('sp_run', { state: 'agent', running: true }), space('sp_ask'))
  // Bots holds only teams and bots.
  expect(screen.queryByRole('group', { name: '브라우저 공간' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '스페이스' }))
  const rows = () =>
    within(screen.getByRole('group', { name: '브라우저 공간' }))
      .getAllByRole('button')
      .map((b) => b.textContent)
  expect(rows()[0]).toMatch(/sp_run/)
  expect(screen.getByText('도움 필요 · 1')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /sp_ask/ }))
  expect(screen.getByText('Body Space sp_ask')).toBeTruthy()
})

const chats = (...ids: string[]) => ({
  v: 1 as const,
  type: 'agents.changed' as const,
  hostId: 'h1',
  sessions: ids.map((sessionId) => summary({ sessionId, title: `Chat ${sessionId}` })),
  available: [],
})
const fromChatAlert = (sessionId: string) =>
  act(
    () =>
      void sw.dispatchEvent(
        new MessageEvent('message', { data: { type: 'open-chat', chat: { hostId: 'h1', sessionId } } }),
      ),
  )

test('an app control notification opens its chat (when closed)', async () => {
  history.replaceState(null, '', '/?mock=1&chatHost=h1&chat=s2')
  const { fake } = await rig()
  expect(location.search).toBe('?mock=1')
  act(() => fake.emit(chats('s1', 's2')))
  expect(screen.getByText('Body Chat s2')).toBeTruthy()
})

test('an app control notification opens its chat (when open), and does not open a closed chat', async () => {
  const { fake } = await rig()
  act(() => fake.emit(chats('s1')))
  fromChatAlert('s1')
  expect(screen.getByText('Body Chat s1')).toBeTruthy()
  fromChatAlert('s9')
  act(() => fake.emit(chats('s1', 's3')))
  act(() => fake.emit(chats('s1', 's3', 's9')))
  expect(screen.queryByText('Body Chat s9')).toBeNull()
})
