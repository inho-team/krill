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
        onSplitRight={noop}
        onContextMenu={onMenu}
        menu={null}
      />
    </I18nProvider>,
  )
  return { onMenu, onActivate, tab: screen.getByRole('tab', { name: 'two' }) }
}
const at = (x: number, pointerType = 'touch') => ({ clientX: x, clientY: 20, pointerType, isPrimary: true })
const hold = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

test('500ms 누르면 좌표와 함께 한 번 부르고, 뗀 뒤의 click은 탭을 바꾸지 않는다', () => {
  const { onMenu, onActivate, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  hold(499)
  expect(onMenu).not.toHaveBeenCalled()
  hold(1)
  expect(onMenu).toHaveBeenCalledExactlyOnceWith('b', 50, 20)
  fireEvent.pointerUp(tab, at(50))
  fireEvent.click(tab)
  expect(onActivate).not.toHaveBeenCalled()
  // 다음 누르기는 평소처럼 탭을 바꾼다.
  fireEvent.pointerDown(tab, at(50))
  fireEvent.pointerUp(tab, at(50))
  fireEvent.click(tab)
  expect(onActivate).toHaveBeenCalledExactlyOnceWith('b')
})

test('click이 오지 않은 길게 누르기 뒤에도 다음 누르기는 된다', () => {
  const { onActivate, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  hold(500)
  fireEvent.pointerCancel(tab, at(50))
  fireEvent.pointerDown(tab, at(50))
  fireEvent.pointerUp(tab, at(50))
  fireEvent.click(tab)
  expect(onActivate).toHaveBeenCalledOnce()
})

test('11px 움직이면 부르지 않는다', () => {
  const { onMenu, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  fireEvent.pointerMove(tab, at(61))
  hold(600)
  expect(onMenu).not.toHaveBeenCalled()
})

test('pointercancel이거나 먼저 떼면 부르지 않는다', () => {
  const { onMenu, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  fireEvent.pointerCancel(tab, at(50))
  hold(600)
  fireEvent.pointerDown(tab, at(50))
  fireEvent.pointerUp(tab, at(50))
  hold(600)
  expect(onMenu).not.toHaveBeenCalled()
})

test('마우스는 부르지 않는다', () => {
  const { onMenu, tab } = rig()
  fireEvent.pointerDown(tab, at(50, 'mouse'))
  hold(600)
  expect(onMenu).not.toHaveBeenCalled()
})

test('길게 눌러 연 메뉴는 이어 오는 contextmenu로 두 번 열리지 않는다', () => {
  const { onMenu, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  hold(500)
  fireEvent.contextMenu(tab, { clientX: 50, clientY: 20 })
  expect(onMenu).toHaveBeenCalledOnce()
})

test('길게 누른 뒤의 흉내 mousedown은 창까지 가지 않아 메뉴를 닫지 않는다', () => {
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

test('Android의 contextmenu가 먼저 오면 그것으로 한 번만 연다', () => {
  const { onMenu, tab } = rig()
  fireEvent.pointerDown(tab, at(50))
  hold(400)
  fireEvent.contextMenu(tab, { clientX: 50, clientY: 20 })
  hold(500)
  expect(onMenu).toHaveBeenCalledOnce()
})
