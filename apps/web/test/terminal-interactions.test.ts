import { test, expect, vi } from 'vitest'
import { resolveTerminalJisYenInput } from '../src/terminal/orca/terminal-jis-yen-input.js'
import { stripTerminalSelectionGutter } from '../src/terminal/orca/terminal-selection-gutter.js'
import { attachTerminalMouseWheelMultiplier } from '../src/terminal/orca/pane-terminal-mouse-wheel.js'
test('copying removes only the common margin and keeps blank lines and relative code indentation', () => {
  expect(stripTerminalSelectionGutter('   test\r\n \r\n     next')).toBe('test\r\n\r\n  next')
  expect(stripTerminalSelectionGutter('first\n  second')).toBe('first\n  second')
  expect(stripTerminalSelectionGutter('  \n ')).toBe('  \n ')
})
test('handles only the real yen key on a Mac JIS keyboard and leaves composition and modifier keys alone', () => {
  const e = {
    type: 'keydown',
    key: '¥',
    code: 'IntlYen',
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
  }
  const opts = { isMac: true, enabled: true }
  expect(resolveTerminalJisYenInput(e, opts)).toEqual({ type: 'input', data: '\\' })
  expect(resolveTerminalJisYenInput({ ...e, type: 'keyup' }, opts)).toEqual({ type: 'suppress' })
  for (const update of [
    { keyCode: 229 },
    { code: 'KeyY' },
    { altKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { metaKey: true },
  ]) {
    expect(resolveTerminalJisYenInput({ ...e, ...update }, opts)).toBeNull()
  }
  expect(resolveTerminalJisYenInput(e, { ...opts, enabled: false })).toBeNull()
  expect(resolveTerminalJisYenInput(e, { ...opts, isMac: false })).toBeNull()
})
test('multiplies wheel steps only in terminals with mouse reporting on, and does not amplify replayed events again', async () => {
  const element = document.createElement('div')
  element.classList.add('enable-mouse-events')
  let handle!: (e: WheelEvent) => boolean
  const modes: { mouseTrackingMode: 'none' | 'vt200' } = { mouseTrackingMode: 'none' }
  attachTerminalMouseWheelMultiplier(
    {
      element,
      rows: 20,
      modes,
      attachCustomWheelEventHandler: (fn) => {
        handle = fn
      },
    },
    { getTuiMouseWheelMultiplier: () => 3 },
  )
  const wheel = (shiftKey = false) => new WheelEvent('wheel', { deltaY: 1, deltaMode: 1, shiftKey })
  expect(handle(wheel())).toBe(true)
  modes.mouseTrackingMode = 'vt200'
  expect(handle(wheel(true))).toBe(true)
  const reports = vi.fn((e: WheelEvent) => handle(e))
  element.addEventListener('wheel', reports)
  expect(handle(wheel())).toBe(false)
  await Promise.resolve()
  expect(reports).toHaveBeenCalledTimes(3)
  expect(reports).toHaveReturnedWith(true)
})

import { resolveTerminalLigaturesEnabled } from '../src/terminal/orca/terminal-ligatures.js'
test('automatic ligatures check only the first font, and a user setting takes priority', () => {
  expect(resolveTerminalLigaturesEnabled('auto', '"JetBrainsMono NF", monospace')).toBe(true)
  expect(resolveTerminalLigaturesEnabled('auto', 'Menlo, "Fira Code"')).toBe(false)
  expect(resolveTerminalLigaturesEnabled('on', 'Menlo')).toBe(true)
  expect(resolveTerminalLigaturesEnabled('off', 'Fira Code')).toBe(false)
})
