import { Terminal } from '@xterm/headless'
import { expect, test } from 'vitest'
import {
  buildBoundedSessionTranscript,
  buildAgentSessionForkPrompt,
  readTerminalContextText,
} from '../src/terminal/session-context.js'
import { forkName } from '../src/terminal/session-fork.js'

function write(term: Terminal, data: string) {
  return new Promise<void>((resolve) => term.write(data, resolve))
}

test('drops only the gap left when a Hangul character wraps at the line end, and keeps real spaces and the alternate screen', async () => {
  const term = new Terminal({ cols: 6, rows: 8, allowProposedApi: true })
  try {
    await write(term, '12345한글\r\n12345 가')
    expect(readTerminalContextText(term)).toBe('12345한글\n12345 가')
    await write(term, '\x1b[?1049h\x1b[Hother')
    expect(readTerminalContextText(term)).toBe('12345한글\n12345 가\nother')
    await write(term, '\x1b[?1049l')
    expect(readTerminalContextText(term)).toBe('12345한글\n12345 가')
  } finally {
    term.dispose()
  }
})

test('reads only the visible rows and the 800 rows before them', async () => {
  const term = new Terminal({ cols: 20, rows: 5, scrollback: 1000, allowProposedApi: true })
  try {
    await write(term, Array.from({ length: 910 }, (_, i) => 'row-' + i).join('\r\n'))
    const lines = readTerminalContextText(term).split('\n')
    expect(lines).toHaveLength(805)
    expect(lines[0]).toBe('row-105')
    expect(lines.at(-1)).toBe('row-909')
  } finally {
    term.dispose()
  }
})

test('strips control strings from the context and wraps the draft in a code fence longer than any in the body', () => {
  const ticks = String.fromCharCode(96).repeat(5)
  const capturedText = '\x1b]0;private\x07\x1b[31mhello\x1b[0m\r\n\n\n\n' + ticks
  const body = 'hello\n\n\n' + ticks
  expect(buildBoundedSessionTranscript(capturedText)).toBe(body)
  const fence = ticks + String.fromCharCode(96)
  expect(buildAgentSessionForkPrompt({ capturedText })).toContain(fence + 'text\n' + body + '\n' + fence)
  expect(buildAgentSessionForkPrompt({ capturedText: ' \x1b[32m\r\n ' })).toBeNull()
})

test('keeps the latest 36,000 characters, counting the omission note and surrogate pairs', () => {
  const input = '🪼'.repeat(23000) + 'end'
  const result = buildBoundedSessionTranscript(input)!
  expect(result.length).toBeLessThanOrEqual(36000)
  const body = result.split('\n\n').at(-1)!
  expect(body.startsWith('🪼')).toBe(true)
  expect(body.endsWith('end')).toBe(true)
  expect(result).toContain('omitted: ' + (input.length - body.length) + ' characters')
})

test('cleans path separators and repeated dots out of branch names and limits them to 48 characters', () => {
  expect(forkName('Feat/My Café..1')).toBe('feat-my-cafe.1-fork')
  expect(forkName('a'.repeat(60))).toHaveLength(48)
})
