import { expect, test } from 'vitest'
import { TerminalQuickCommand } from '@pitter/protocol'
import { quickInput } from '../src/terminal/quick.js'

test('여러 줄은 빈 줄을 빼고 연결하며 실행할 때만 마지막에 Enter를 한 번 붙인다', () => {
  const c = { kind: 'shell', label: '확인', text: '  pwd\r\n \n echo ready\r  echo done\n', enter: false } as const
  expect(quickInput(c)).toBe('pwd; echo ready; echo done')
  expect(quickInput({ ...c, enter: true })).toBe('pwd; echo ready; echo done\r')
})
test('빠른 명령은 셸의 글자 수와 요청 블록의 UTF-8 크기를 각각 검사한다', () => {
  const shell = { kind: 'shell', label: '목록', enter: true }
  expect(TerminalQuickCommand.safeParse({ ...shell, text: '가'.repeat(4000) }).success).toBe(true)
  expect(TerminalQuickCommand.safeParse({ ...shell, text: 'a'.repeat(4001) }).success).toBe(false)
  const ai = { kind: 'agent', label: '요청', agent: 'codex' }
  expect(TerminalQuickCommand.safeParse({ ...ai, text: '가'.repeat(80000) }).success).toBe(true)
  expect(TerminalQuickCommand.safeParse({ ...ai, text: '가'.repeat(88000) }).success).toBe(false)
  expect(TerminalQuickCommand.safeParse({ ...ai, text: '"'.repeat(131072) }).success).toBe(false)
})
