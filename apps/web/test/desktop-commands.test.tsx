import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

type Cmd = 'new-terminal' | 'new-browser' | 'close-tab' | 'settings'
let fire: ((c: Cmd) => void) | undefined

afterEach(() => {
  delete (window as { pitter?: unknown }).pitter
  fire = undefined
})

async function setup() {
  window.pitter = {
    sessionToken: 't',
    appVersion: '0',
    platform: 'darwin',
    onCommand: (cb) => {
      fire = cb
      return () => (fire = undefined)
    },
  }
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await act(() => new Promise((r) => setTimeout(r, 0)))
  return { fake, store }
}

test('menu new-terminal opens a terminal in the selected worktree', async () => {
  const { fake, store } = await setup()
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' }))
  act(() => fire!('new-terminal'))
  expect(fake.sent.find((m) => m.type === 'terminal.open')).toMatchObject({ worktreeId: 'wt-tabs' })
})

test('menu close-tab closes the active tab', async () => {
  const { store } = await setup()
  act(() => {
    store.attachTerminal('h1', 'term-1', 'a')
    store.attachTerminal('h1', 'term-2', 'b')
  })
  act(() => fire!('close-tab'))
  expect(
    store.get().tabs.map((t) => (t.kind === 'terminal' ? t.panes[0]!.title : t.kind === 'file' ? t.path : t.title)),
  ).toEqual(['a'])
})

// 설정 화면 전체를 그려, 다른 묶음과 함께 돌면 5초를 넘기도 한다.
test('menu settings opens settings on General, pairing QR opens phone access', { timeout: 20_000 }, async () => {
  await setup()
  act(() => fire!('settings'))
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'General' }).getAttribute('aria-current')).toBe('page')
  await act(() => new Promise((r) => setTimeout(r, 0)))
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
  // 헤더 ⚙도 같은 대화상자를 연다. Daemons의 페어링 QR은 폰 접속 대화상자로 바꾼다.
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  fireEvent.click(screen.getByRole('button', { name: 'Daemons · remote' }))
  fireEvent.click(screen.getByRole('button', { name: 'Show pairing QR' }))
  expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
  expect(screen.getByRole('dialog', { name: 'Phone access' })).toBeTruthy()
})

test('menu new-browser opens a browser tab', async () => {
  const { fake } = await setup()
  await act(async () => fire!('new-browser'))
  expect(fake.browserCalls).toEqual(['open about:blank'])
})
