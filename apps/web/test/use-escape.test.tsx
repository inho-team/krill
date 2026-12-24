import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useEscape } from '../src/theme/useEscape.js'

afterEach(cleanup)

function Box({ onClose }: { onClose(): void }) {
  useEscape(onClose)
  return null
}

test('Esc는 맨 위 창만 닫고, 이미 처리한 Esc는 무시한다', () => {
  const back = vi.fn()
  const front = vi.fn()
  const view = render(<Box onClose={back} />)
  view.rerender(
    <>
      <Box key="a" onClose={back} />
      <Box key="b" onClose={front} />
    </>,
  )
  fireEvent.keyDown(window, { key: 'Escape' })
  expect([back.mock.calls.length, front.mock.calls.length]).toEqual([0, 1])
  // 뒤 창이 다시 그려져도 순서는 그대로다.
  const back2 = vi.fn()
  view.rerender(
    <>
      <Box key="a" onClose={back2} />
      <Box key="b" onClose={front} />
    </>,
  )
  fireEvent.keyDown(window, { key: 'Escape' })
  expect([back2.mock.calls.length, front.mock.calls.length]).toEqual([0, 2])
  view.rerender(<Box key="a" onClose={back2} />)
  const handled = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
  handled.preventDefault()
  window.dispatchEvent(handled)
  expect(back2).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(back2).toHaveBeenCalledTimes(1)
})
