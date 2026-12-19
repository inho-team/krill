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
  b.push('echo a\r')
  b.push('echo b\r')
  b.push('echo c\r')
  vi.advanceTimersByTime(16)
  expect(sent).toEqual(['echo a\recho b\recho c\r'])
})

test('flushes at once when the buffer grows past the limit', () => {
  const sent: string[] = []
  const b = createInputBatcher((d) => sent.push(d), { maxBytes: 8 })
  b.push('12345')
  b.push('67890')
  expect(sent).toEqual(['1234567890'])
})
