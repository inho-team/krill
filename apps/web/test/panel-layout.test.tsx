import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { useCovered } from '../src/browser/cover.js'
import { panelLayoutFor } from '../src/chrome/panel-layout.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const initial = window.innerWidth
const setWidth = (w: number) =>
  act(() => {
    window.innerWidth = w
    window.dispatchEvent(new Event('resize'))
  })
afterEach(() => void (window.innerWidth = initial))

test.each([
  [641, 'drawer', 'drawer'],
  [899, 'drawer', 'drawer'],
  [900, 'docked', 'drawer'],
  [1159, 'docked', 'drawer'],
  [1160, 'docked', 'docked'],
])('width %i', (w, left, right) => expect(panelLayoutFor(w)).toEqual({ left, right }))

/** Also checks whether the center pane is covered (the condition for detaching the native browser page). */
function Cover() {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} data-testid="cover">
      {String(useCovered(ref, true))}
    </div>
  )
}

async function rig(width = 820) {
  setWidth(width)
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
      <Cover />
    </I18nProvider>,
  )
  await act(() => new Promise((r) => setTimeout(r, 0)))
  return { store, fake }
}
const openLeft = () => fireEvent.click(screen.getByRole('button', { name: 'Open left panel' }))
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('the drawer starts closed and opens with the header button', async () => {
  await rig()
  expect(screen.queryByRole('dialog')).toBeNull()
  openLeft()
  expect(screen.getByRole('dialog', { name: 'Left panel' })).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'Open right panel' }))
  expect(screen.getByRole('dialog', { name: 'Right panel' })).toBeTruthy()
})

test('opening a terminal closes it, and switching tabs inside the panel does not', async () => {
  const { store } = await rig()
  openLeft()
  fireEvent.click(screen.getByRole('button', { name: 'Bots' }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Channels' }))
  fireEvent.click(screen.getByRole('button', { name: /zsh/ }))
  expect(store.get().tabs).toHaveLength(1)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('opening a session from Needs you in the header closes it too', async () => {
  const { store, fake } = await rig()
  const session = summary({ status: 'attention' })
  act(() => fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [session], available: ['claude'] }))
  openLeft()
  fireEvent.click(screen.getByRole('button', { name: /^Needs you/ }))
  expect(store.get().tabs).toHaveLength(1)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the tab menu does not go past the right edge of the screen', async () => {
  const { store } = await rig()
  act(() => store.attachTerminal('h1', 'term-1', 'zsh'))
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(180)
  fireEvent.contextMenu(screen.getByRole('tab', { name: /zsh/ }), { clientX: 750, clientY: 60 })
  expect(screen.getByRole('menu').style.left).toBe('632px')
  width.mockRestore()
})

test('pressing the terminal already being viewed closes it too', async () => {
  const { store } = await rig()
  act(() => store.attachTerminal('h1', 'term-1', 'zsh'))
  openLeft()
  const dialog = screen.getByRole('dialog')
  fireEvent.click([...dialog.querySelectorAll('button')].find((b) => /zsh/.test(b.textContent ?? ''))!)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('closes on an outside press and Escape', async () => {
  await rig()
  openLeft()
  fireEvent.click(document.querySelector('[data-drawer-backdrop]')!)
  expect(screen.queryByRole('dialog')).toBeNull()
  openLeft()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('widening while open removes the scrim and shows the panel in place', async () => {
  await rig()
  openLeft()
  setWidth(1440)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.querySelector('[data-drawer-backdrop]')).toBeNull()
  expect(document.querySelector('aside[data-region="left"]')).toBeTruthy()
  expect(document.querySelector('aside[data-region="right"]')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Open left panel' })).toBeNull()
  // Does not open by itself when it narrows again.
  setWidth(820)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('an open drawer counts as covering, so the native page is detached', async () => {
  await rig()
  expect(screen.getByTestId('cover').textContent).toBe('false')
  openLeft()
  await settle()
  expect(screen.getByTestId('cover').textContent).toBe('true')
})

test('Escape does not close the drawer while a dialog is open above it', async () => {
  await rig()
  openLeft()
  fireEvent.click(screen.getByRole('button', { name: 'Add space' }))
  expect(screen.getAllByRole('dialog')).toHaveLength(2)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.getByRole('dialog', { name: 'Left panel' })).toBeTruthy()
})

test('a plain folder hides Git and PR and reads only files', async () => {
  setWidth(1440)
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: [{ ...sampleTree[0]!, folderOnly: true }] } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await settle()
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  await settle()
  expect(screen.queryByRole('tab', { name: /^Git|^Checks/ })).toBeNull()
  expect(fake.reads).toContain('list:')
  expect(fake.reads.some((r) => r.startsWith('status:'))).toBe(false)
})

test('selecting another worktree closes an open file writing dialog', async () => {
  const { store } = await rig(1440)
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: /^New file/i }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' }))
  await settle()
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the version shows at the top left only in the app', async () => {
  await rig(1440)
  expect(screen.getByRole('img', { name: 'Pitter' })).toBeTruthy()
  expect(document.querySelector('[data-app-version]')).toBeNull()
  cleanup()
  vi.stubGlobal('pitter', { appVersion: '0' })
  await rig(1440)
  expect(document.querySelector('[data-app-version]')?.textContent).toBe('v0')
  vi.unstubAllGlobals()
})

test('a confirmation (alertdialog) detaches the page even without overlapping', async () => {
  const { rerender } = render(<Cover />)
  expect(screen.getByTestId('cover').textContent).toBe('false')
  rerender(
    <>
      <Cover />
      <div role="alertdialog" aria-modal="true" />
    </>,
  )
  await vi.waitFor(() => expect(screen.getByTestId('cover').textContent).toBe('true'))
})
