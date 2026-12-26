import { DEFAULT_SETTINGS } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { chatFontOf } from '../src/settings/appearance.js'
import { terminalOptions } from '../src/terminal/pane-preferences.js'

afterEach(() => vi.unstubAllGlobals())

test('terminal defaults follow the screen, OS and brightness, and values chosen by hand are used as is', () => {
  vi.stubGlobal('navigator', { platform: 'MacIntel' })
  expect(terminalOptions(DEFAULT_SETTINGS, false, false)).toMatchObject({
    lineHeight: 1,
    fontWeight: 500,
    minimumContrastRatio: 3,
    scrollSensitivity: 1.15,
  })
  expect(terminalOptions(DEFAULT_SETTINGS, true, true)).toMatchObject({
    lineHeight: 1.7,
    fontWeight: 400,
    minimumContrastRatio: 4.5,
    scrollSensitivity: 1,
  })
  vi.stubGlobal('navigator', { platform: 'Win32' })
  expect(terminalOptions(DEFAULT_SETTINGS, false, false).fontWeight).toBe(400)
  const picked = {
    ...DEFAULT_SETTINGS,
    terminalLineHeight: 1.4,
    terminalFontWeight: 600,
    terminalMinimumContrastRatio: 7,
    terminalScrollSensitivity: 2,
  } as const
  expect(terminalOptions(picked, true, false)).toMatchObject({
    lineHeight: 1.4,
    fontWeight: 600,
    minimumContrastRatio: 7,
    scrollSensitivity: 2,
  })
})

test('chat line height is an integer px fitted to the font size, and only phone inputs start at 14px', () => {
  expect(chatFontOf(DEFAULT_SETTINGS)).toMatchObject({ fontSize: 13, lineHeight: '20px' })
  expect(chatFontOf(DEFAULT_SETTINGS, true)).toMatchObject({ fontSize: 14, lineHeight: '22px' })
  const big = { ...DEFAULT_SETTINGS, nativeChatFontSize: 24, nativeChatLineHeight: 1.5 } as const
  expect(chatFontOf(big, true)).toMatchObject({ fontSize: 24, lineHeight: '36px' })
})
