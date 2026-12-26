import { test, expect } from 'vitest'
import { transcriptLine } from '../src/terminal/TerminalDictation.js'
import { inputPreferences } from '../src/voice/input-preferences.js'

test('does not send control keys or line breaks to the shell', () => {
  expect(transcriptLine('  one\r\ntwo\nthree\u2028four\u2029five\n')).toBe('one two three four five')
  for (const key of ['\u001b', '\u0003', '\u007f', '\u009b', '\t']) expect(transcriptLine('a' + key + 'b')).toBeNull()
  expect(transcriptLine(' \r\n')).toBe('')
})
test('keeps old microphone settings and skips confirmation only when it was explicitly turned off', () => {
  const key = 'pitter.voice.input.v1'
  const old = { deviceId: 'usb', label: 'mic', silence: '30' }
  try {
    for (const value of [undefined, null, 'false', true, false]) {
      localStorage.setItem(key, JSON.stringify({ ...old, terminalConfirmBeforeInsert: value }))
      expect(inputPreferences()).toEqual({ ...old, terminalConfirmBeforeInsert: value !== false })
    }
  } finally {
    localStorage.removeItem(key)
  }
})
