import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createInputBatcher } from '../src/terminal/input.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('sends composed hangul once', () => {
  const sent: string[] = []
  const b = createInputBatcher((d) => sent.push(d))
  // macOS 한글 IME에서 xterm onData가 확정 글자를 잇달아 내는 흐름
  b.push('한')
  b.push('글')
  expect(sent).toEqual([])
  vi.advanceTimersByTime(16)
  expect(sent).toEqual(['한글'])
  vi.advanceTimersByTime(100)
  expect(sent).toEqual(['한글'])
})

test('pastes multiline as one send', () => {
  const sent: string[] = []
  const b = createInputBatcher((d) => sent.push(d))
  // xterm은 붙여 넣기를 onData 한 번으로 준다(셸이 켜면 bracketed paste로 감쌈).
  b.push('\x1b[200~echo a\recho b\recho c\x1b[201~')
  vi.advanceTimersByTime(16)
  expect(sent).toEqual(['\x1b[200~echo a\recho b\recho c\x1b[201~'])
})

test('flushes at once when the buffer grows past the limit', () => {
  const sent: string[] = []
  const b = createInputBatcher((d) => sent.push(d), { maxBytes: 8 })
  b.push('12345')
  b.push('67890')
  expect(sent).toEqual(['1234567890'])
})

// 셸이 "명령1\r명령2\r"를 한 번에 받으면 뒤 명령을 실행하지 않는다(e2e에서 확인). Enter 뒤 새 입력은 따로 보낸다.
test('enter then next keystrokes go as separate sends', () => {
  const sent: string[] = []
  const b = createInputBatcher((d) => sent.push(d))
  b.push('ls')
  b.push('\r')
  b.push('p')
  b.push('wd\r')
  vi.advanceTimersByTime(16)
  expect(sent).toEqual(['ls\r', 'pwd\r'])
})
