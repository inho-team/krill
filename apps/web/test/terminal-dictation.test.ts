import { test, expect } from 'vitest'
import { transcriptLine } from '../src/terminal/TerminalDictation.js'
import { inputPreferences } from '../src/voice/input-preferences.js'

test('쉘에 제어 키나 줄바꿈을 보내지 않는다', () => {
  expect(transcriptLine('  하나\r\n둘\n셋\u2028넷\u2029다섯\n')).toBe('하나 둘 셋 넷 다섯')
  for (const key of ['\u001b', '\u0003', '\u007f', '\u009b', '\t']) expect(transcriptLine('a' + key + 'b')).toBeNull()
  expect(transcriptLine(' \r\n')).toBe('')
})
test('예전 마이크 설정을 유지하고 명시적으로 끈 경우에만 확인을 건너뛴다', () => {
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
