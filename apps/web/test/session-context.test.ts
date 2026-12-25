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

test('한글이 줄 끝에 걸려 생긴 빈칸만 버리고 실제 공백과 대체 화면을 유지한다', async () => {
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

test('보이는 행과 그 직전 800행만 읽는다', async () => {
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

test('문맥의 제어 문자열을 제거하고 본문보다 긴 코드 울타리로 초안을 감싼다', () => {
  const ticks = String.fromCharCode(96).repeat(5)
  const capturedText = '\x1b]0;private\x07\x1b[31mhello\x1b[0m\r\n\n\n\n' + ticks
  const body = 'hello\n\n\n' + ticks
  expect(buildBoundedSessionTranscript(capturedText)).toBe(body)
  const fence = ticks + String.fromCharCode(96)
  expect(buildAgentSessionForkPrompt({ capturedText })).toContain(fence + 'text\n' + body + '\n' + fence)
  expect(buildAgentSessionForkPrompt({ capturedText: ' \x1b[32m\r\n ' })).toBeNull()
})

test('생략 표시와 서로게이트 쌍을 포함해 최근 36,000자 안으로 자른다', () => {
  const input = '🪼'.repeat(23000) + '끝'
  const result = buildBoundedSessionTranscript(input)!
  expect(result.length).toBeLessThanOrEqual(36000)
  const body = result.split('\n\n').at(-1)!
  expect(body.startsWith('🪼')).toBe(true)
  expect(body.endsWith('끝')).toBe(true)
  expect(result).toContain('omitted: ' + (input.length - body.length) + ' characters')
})

test('분기 이름에서 경로 구분자와 연속된 점을 정리하고 48자로 제한한다', () => {
  expect(forkName('Feat/My Café..1')).toBe('feat-my-cafe.1-fork')
  expect(forkName('a'.repeat(60))).toHaveLength(48)
})
