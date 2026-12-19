import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createKrillStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { NewTabMenu } from '../src/terminal/NewTabMenu.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('only Terminal item is enabled', () => {
  render(
    <I18nProvider lang="en">
      <NewTabMenu onTerminal={() => {}} />
    </I18nProvider>,
  )
  const items = screen.getAllByRole('menuitem')
  expect(
    items
      .filter((i) => !i.hasAttribute('disabled') && i.getAttribute('aria-disabled') !== 'true')
      .map((i) => i.textContent),
  ).toEqual([expect.stringContaining('Terminal')])
  expect(items.length).toBeGreaterThan(1)
})

test('menu closes and new tab becomes active', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createKrillStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={(tab) => <div data-testid={`body-${tab.id}`} />} />
    </I18nProvider>,
  )
  await flush()
  store.attachTerminal('h1', 'term-1', 'zsh')
  store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' })
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
  fireEvent.click(screen.getByRole('menuitem', { name: /Terminal/ }))
  expect(screen.queryByRole('menu')).toBeNull()
  const open = fake.sent.find((m) => m.type === 'terminal.open') as { reqId: string; worktreeId: string }
  expect(open.worktreeId).toBe('wt-tabs')
  await act(async () => {
    fake.emit({ v: 1, type: 'terminal.opened', reqId: open.reqId, hostId: 'h1', terminalId: 'term-9' })
  })
  await flush()
  const s = store.get()
  expect(s.tabs).toHaveLength(2)
  expect(s.activeTabId).toBe(s.tabs[1]!.id)
  const centerTabs = [...document.querySelectorAll('[data-tab] [role="tab"]')]
  expect(centerTabs.map((e) => e.getAttribute('aria-selected'))).toEqual(['false', 'true'])
})
