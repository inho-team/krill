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

test('비활성 탭의 닫기 버튼에도 접근 가능한 이름을 제공한다', () => {
  renderRow()
  expect(screen.getByLabelText('Close zsh · st tab')).toBeTruthy()
  expect(screen.getByLabelText('Close cargo build tab')).toBeTruthy()
})

test('활성 탭만 키보드 탭 이동의 시작점으로 둔다', () => {
  renderRow()
  const active = screen.getByRole('tab', { name: 'zsh · st' })
  const inactive = screen.getByRole('tab', { name: 'cargo build' })
  expect(active.closest('[data-tab]')?.getAttribute('data-active')).toBe('true')
  expect(inactive.closest('[data-tab]')?.getAttribute('data-active')).toBe('false')
  expect(active.tabIndex).toBe(0)
  expect(inactive.tabIndex).toBe(-1)
})
