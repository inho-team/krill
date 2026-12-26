import { DEFAULT_SETTINGS } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { demoSettings } from '../src/api/demo-settings.js'

test('takes only skin and theme from the address and ignores unknown values', () => {
  expect(demoSettings('?mock=1&skin=navy&theme=light')).toEqual({ ...DEFAULT_SETTINGS, skin: 'navy', theme: 'light' })
  expect(demoSettings('?skin=none&theme=system&showTasksButton=')).toEqual(DEFAULT_SETTINGS)
})
