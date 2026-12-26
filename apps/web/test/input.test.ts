import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createInputBatcher } from '../src/terminal/input.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('sends composed hangul once', () => {
  const sent: string[] = []
  const b = createInputBatcher((d) => sent.push(d))
  // How xterm onData emits committed characters in a row with the macOS Korean IME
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
  // xterm gives a paste as a single onData (wrapped in bracketed paste if the shell turned it on).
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

// If a shell receives "command1\r command2\r" at once, it does not run the later command (confirmed in e2e). New input after Enter is sent separately.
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
