import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { TabRow } from '../src/chrome/TabRow.js'
import { I18nProvider } from '../src/i18n/index.js'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const tabs = [
  { id: 'a', kind: 'terminal' as const, panes: [{ hostId: 'h', terminalId: '1', title: 'one' }], sizes: [1] },
  { id: 'b', kind: 'terminal' as const, panes: [{ hostId: 'h', terminalId: '2', title: 'two' }], sizes: [1] },
]
const noop = () => undefined

function rig() {
  const onMenu = vi.fn()
  const onActivate = vi.fn()
  render(
    <I18nProvider lang="en">
      <TabRow
        tabs={tabs}
        activeTabId="a"
        onActivate={onActivate}
        onClose={noop}
        onNewTab={noop}
        onContextMenu={onMenu}
        menu={null}
      />
    </I18nProvider>,
  )
  return { onMenu, onActivate, tab: screen.getByRole('tab', { name: 'two' }) }
}
const at = (x: number, pointerType = 'touch') => ({ clientX: x, clientY: 20, pointerType, isPrimary: true })
const hold = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

test('a 500ms press calls it once with coordinates, and the click after release does not change the tab', () => {
  const { onMenu, onActivate, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  hold(499)
  expect(onMenu).not.toHaveBeenCalled()
  hold(1)
  expect(onMenu).toHaveBeenCalledExactlyOnceWith('b', 50, 20)
  fireEvent.pointerUp(tab, at(50))
  fireEvent.click(tab)
  expect(onActivate).not.toHaveBeenCalled()
  // The next press changes the tab as usual.
  fireEvent.pointerDown(tab, at(50))
  fireEvent.pointerUp(tab, at(50))
  fireEvent.click(tab)
  expect(onActivate).toHaveBeenCalledExactlyOnceWith('b')
})

test('the next press works even after a long press without a click', () => {
  const { onActivate, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  hold(500)
  fireEvent.pointerCancel(tab, at(50))
  fireEvent.pointerDown(tab, at(50))
  fireEvent.pointerUp(tab, at(50))
  fireEvent.click(tab)
  expect(onActivate).toHaveBeenCalledOnce()
})

test('does not call it after moving 11px', () => {
  const { onMenu, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  fireEvent.pointerMove(tab, at(61))
  hold(600)
  expect(onMenu).not.toHaveBeenCalled()
})

test('does not call it on pointercancel or an early release', () => {
  const { onMenu, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  fireEvent.pointerCancel(tab, at(50))
  hold(600)
  fireEvent.pointerDown(tab, at(50))
  fireEvent.pointerUp(tab, at(50))
  hold(600)
  expect(onMenu).not.toHaveBeenCalled()
})

test('does not call it for a mouse', () => {
  const { onMenu, tab } = rig()
  fireEvent.pointerDown(tab, at(50, 'mouse'))
  hold(600)
  expect(onMenu).not.toHaveBeenCalled()
})

test('a menu opened by a long press is not opened twice by the contextmenu that follows', () => {
  const { onMenu, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  hold(500)
  fireEvent.contextMenu(tab, { clientX: 50, clientY: 20 })
  expect(onMenu).toHaveBeenCalledOnce()
})

test('the synthesized mousedown after a long press does not reach the window, so the menu stays open', () => {
  const { tab } = rig()
  const onDown = vi.fn()
  window.addEventListener('mousedown', onDown)
  fireEvent.pointerDown(tab, at(50))
  hold(500)
  fireEvent.pointerUp(tab, at(50))
  fireEvent.mouseDown(tab)
  expect(onDown).not.toHaveBeenCalled()
  fireEvent.pointerDown(tab, at(50, 'mouse'))
  fireEvent.mouseDown(tab)
  expect(onDown).toHaveBeenCalledOnce()
  window.removeEventListener('mousedown', onDown)
})

test('if the Android contextmenu comes first, opens just once from that', () => {
  const { onMenu, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  hold(400)
  fireEvent.contextMenu(tab, { clientX: 50, clientY: 20 })
  hold(500)
  expect(onMenu).toHaveBeenCalledOnce()
})
