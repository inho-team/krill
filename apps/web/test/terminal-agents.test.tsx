import type { AgentSummary } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { NotesDialog } from '../src/browser/NotesDialog.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const term = (id: string, over: Partial<AgentSummary> = {}) =>
  summary({ sessionId: id, terminalId: id, worktreeId: 'wt-main', title: `Job ${id}`, ...over })

async function setup(phone = false) {
  const [repo] = sampleTree
  const main = { ...repo!.worktrees[0]!, terminals: ['krill:s1', 'krill:s2'].map((id) => ({ id, title: 'pwsh' })) }
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: [{ ...repo!, worktrees: [main] }] } })
  const store = createPitterStore(fake.client)
  const props = { store, renderTab: () => null }
  render(
    <I18nProvider lang="en">
      {phone ? <MobileApp {...props} who={undefined} lang="en" onLang={() => {}} /> : <App {...props} version="0" />}
    </I18nProvider>,
  )
  await flush()
  const show = (...sessions: AgentSummary[]) =>
    act(async () => fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions, available: [] }))
  return { store, show }
}
const dots = () => [...document.querySelectorAll('[data-dot]')].map((e) => e.getAttribute('data-dot'))

test('the terminal row in the space tree shows its state, and clicking opens that terminal only once', async () => {
  const { store, show } = await setup()
  await show(term('krill:s1', { status: 'attention', lastMessage: 'approve Write' }))
  const row = document.querySelector<HTMLElement>('button[data-terminal-id="krill:s1"]')!
  expect(row.title).toContain('approve Write')
  expect(within(row).getByText('Needs you')).toBeTruthy()
  for (let i = 0; i < 2; i++) fireEvent.click(row)
  expect(store.get().tabs).toEqual([
    expect.objectContaining({ kind: 'terminal', panes: [expect.objectContaining({ terminalId: 'krill:s1' })] }),
  ])
})

test('a terminal tab shows a state dot, and a split tab shows the more urgent side', async () => {
  const { store, show } = await setup()
  await act(async () => store.attachTerminal('h1', 'krill:s1', 'pwsh'))
  await show(term('krill:s1', { status: 'working' }))
  expect(dots()).toEqual(['working'])
  const [tab] = store.get().tabs
  if (tab?.kind !== 'terminal') throw new Error('not a terminal tab')
  // Splitting the screen adds a pane to the same tab.
  await act(async () => void tab.panes.push({ hostId: 'h1', terminalId: 'krill:s2', title: 'pwsh' }))
  await show(term('krill:s1', { status: 'working' }), term('krill:s2', { status: 'attention' }))
  expect(dots()).toEqual(['attention'])
  await show()
  expect(dots()).toEqual([])
})

test('a phone worktree shows a single terminal row, with a dot', async () => {
  const { store, show } = await setup(true)
  await show(term('krill:s1', { status: 'attention' }), term('krill:s2', { status: 'idle' }))
  fireEvent.click(screen.getByRole('button', { name: 'Spaces' }))
  const tree = document.querySelector<HTMLElement>('[data-kind="worktree"]')!
  expect(within(tree).queryByText('Job krill:s1')).toBeNull()
  const row = tree.querySelector('[data-terminal-id="krill:s1"]')!
  expect(row.querySelector('[data-dot="attention"]')).toBeTruthy()
  fireEvent.click(screen.getByText('Job krill:s1'))
  expect(store.get().tabs[0]).toMatchObject({ kind: 'terminal' })
  // The tab in the session screen has a dot too.
  expect(document.querySelector('[data-mobile-tab] [data-dot="attention"]')).toBeTruthy()
})

test('terminal agents are not listed among chats that can receive a page element', async () => {
  const { store, show } = await setup()
  await show(term('krill:s1', { status: 'idle' }))
  const element = { url: 'http://localhost/', title: '', selector: 'a', html: '<a>', text: '', styles: {} }
  render(
    <I18nProvider lang="en">
      <NotesDialog
        store={store}
        notes={[{ id: 1, say: '', withImage: true, element: element as never }]}
        onChange={() => {}}
        onClose={() => {}}
      />
    </I18nProvider>,
  )
  expect(within(screen.getByRole('dialog')).queryByText(/Job krill:s1/)).toBeNull()
})
