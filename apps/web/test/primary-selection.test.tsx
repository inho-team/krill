import { fireEvent, render, renderHook } from '@testing-library/react'
import { expect, test } from 'vitest'
import { selectionEnabled, usePrimarySelection } from '../src/settings/primary-selection.js'

test('uses platform defaults only in auto mode', () => {
  for (const agent of ['Macintosh', 'X11; Linux x86_64']) expect(selectionEnabled('auto', agent)).toBe(true)
  for (const agent of ['Windows NT', 'Linux; Android']) expect(selectionEnabled('auto', agent)).toBe(false)
  expect(selectionEnabled('on', 'Windows NT')).toBe(true)
  expect(selectionEnabled('off', 'Macintosh')).toBe(false)
})

test('middle click skips secrets, suppresses duplicate paste and clears the buffer when disabled', () => {
  const { rerender } = renderHook(({ mode }: { mode: 'on' | 'off' }) => usePrimarySelection(mode), {
    initialProps: { mode: 'on' as 'on' | 'off' },
  })
  const { container } = render(
    <>
      <input defaultValue="safe" />
      <input type="password" defaultValue="secret" />
      <input data-private-input="" defaultValue="pair" />
      <textarea maxLength={3} />
    </>,
  )
  for (const el of container.querySelectorAll('input')) {
    el.focus()
    el.select()
    document.dispatchEvent(new Event('selectionchange'))
  }
  const target = container.querySelector('textarea')!
  fireEvent.mouseDown(target, { button: 1 })
  expect(target.value).toBe('saf')
  expect(fireEvent.paste(target)).toBe(false)
  fireEvent.keyDown(target, { key: 'v', ctrlKey: true })
  expect(fireEvent.paste(target)).toBe(true)
  rerender({ mode: 'off' })
  target.value = ''
  fireEvent.mouseDown(target, { button: 1 })
  expect(target.value).toBe('')
  rerender({ mode: 'on' })
  fireEvent.mouseDown(target, { button: 1 })
  expect(target.value).toBe('')
})
