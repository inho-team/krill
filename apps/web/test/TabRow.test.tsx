import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { TabRow } from '../src/chrome/TabRow.js'
import { I18nProvider } from '../src/i18n/index.js'

const tabs = [
  { id: 'a', kind: 'terminal' as const, panes: [{ hostId: 'h', terminalId: '1', title: 'zsh · st' }], sizes: [1] },
  { id: 'b', kind: 'terminal' as const, panes: [{ hostId: 'h', terminalId: '2', title: 'cargo build' }], sizes: [1] },
]
const noop = () => undefined
const renderRow = () =>
  render(
    <I18nProvider lang="en">
      <TabRow tabs={tabs} activeTabId="a" onActivate={noop} onClose={noop} onNewTab={noop} menu={null} />
    </I18nProvider>,
  )

test('gives the close buttons of inactive tabs an accessible name too', () => {
  renderRow()
  expect(screen.getByLabelText('Close zsh · st tab')).toBeTruthy()
  expect(screen.getByLabelText('Close cargo build tab')).toBeTruthy()
})

test('only the active tab is the starting point for keyboard tab movement', () => {
  renderRow()
  const active = screen.getByRole('tab', { name: 'zsh · st' })
  const inactive = screen.getByRole('tab', { name: 'cargo build' })
  expect(active.closest('[data-tab]')?.getAttribute('data-active')).toBe('true')
  expect(inactive.closest('[data-tab]')?.getAttribute('data-active')).toBe('false')
  expect(active.tabIndex).toBe(0)
  expect(inactive.tabIndex).toBe(-1)
})
