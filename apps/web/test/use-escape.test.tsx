import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useEscape } from '../src/theme/useEscape.js'

afterEach(cleanup)

function Box({ onClose }: { onClose(): void }) {
  useEscape(onClose)
  return null
}

test('Esc closes only the top window and ignores an Esc that was already handled', () => {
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
  // The order holds even when a window behind is redrawn.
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
