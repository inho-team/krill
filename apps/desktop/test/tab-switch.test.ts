import { expect, test } from 'vitest'
import { tabSwitchCommand } from '../src/tab-switch.js'
test('Ctrl+Tab only changes direction and switches when Control is released', () => {
  const input = {
    type: 'keyDown',
    key: 'Tab',
    control: true,
    shift: false,
    meta: false,
    alt: false,
    isComposing: false,
  } as const
  expect(tabSwitchCommand(input)).toBe('tab-forward')
  expect(tabSwitchCommand({ ...input, shift: true })).toBe('tab-back')
  expect(tabSwitchCommand({ ...input, key: 'Control', type: 'keyUp', control: false })).toBe('tab-commit')
  expect(tabSwitchCommand({ ...input, type: 'keyUp' })).toBeUndefined()
  for (const other of [{ control: false }, { meta: true }, { alt: true }, { isComposing: true }, { key: 'a' }])
    expect(tabSwitchCommand({ ...input, ...other })).toBeUndefined()
})
