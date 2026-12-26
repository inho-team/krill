import { DEFAULT_SETTINGS } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { demoSettings } from '../src/api/demo-settings.js'

test('주소에서 스킨과 테마만 고르고 모르는 값은 버린다', () => {
  expect(demoSettings('?mock=1&skin=navy&theme=light')).toEqual({ ...DEFAULT_SETTINGS, skin: 'navy', theme: 'light' })
  expect(demoSettings('?skin=none&theme=system&showTasksButton=')).toEqual(DEFAULT_SETTINGS)
})
