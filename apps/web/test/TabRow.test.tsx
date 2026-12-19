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
      <TabRow
        tabs={tabs}
        activeTabId="a"
        onActivate={noop}
        onClose={noop}
        onNewTab={noop}
        onSplitRight={noop}
        menu={null}
      />
    </I18nProvider>,
  )

test('모든 탭에 닫기 버튼이 늘 보이고 aria-label은 "Close {이름} tab"', () => {
  renderRow()
  expect(screen.getByLabelText('Close zsh · st tab')).toBeTruthy()
  expect(screen.getByLabelText('Close cargo build tab')).toBeTruthy()
})

test('활성 탭은 위 2px 강조 줄과 bg 바탕', () => {
  renderRow()
  const active = screen.getByText('zsh · st').closest('[data-tab]') as HTMLElement
  const inactive = screen.getByText('cargo build').closest('[data-tab]') as HTMLElement
  expect(active.style.borderTop).toBe('2px solid var(--accent)')
  expect(active.style.background).toBe('var(--bg)')
  expect(inactive.style.borderTop).toBe('2px solid transparent')
})
