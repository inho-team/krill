import { expect, test } from 'vitest'
import { TerminalQuickCommand } from '@pitter/protocol'
import { quickInput } from '../src/terminal/quick.js'

test('joins several lines without blank ones, and adds a single Enter at the end only when running', () => {
  const c = { kind: 'shell', label: '확인', text: '  pwd\r\n \n echo ready\r  echo done\n', enter: false } as const
  expect(quickInput(c)).toBe('pwd; echo ready; echo done')
  expect(quickInput({ ...c, enter: true })).toBe('pwd; echo ready; echo done\r')
})
test('quick commands check the character count for shells and the UTF-8 size for prompt blocks separately', () => {
  const shell = { kind: 'shell', label: '목록', enter: true }
  expect(TerminalQuickCommand.safeParse({ ...shell, text: '가'.repeat(4000) }).success).toBe(true)
  expect(TerminalQuickCommand.safeParse({ ...shell, text: 'a'.repeat(4001) }).success).toBe(false)
  const ai = { kind: 'agent', label: 'Request', agent: 'codex' }
  expect(TerminalQuickCommand.safeParse({ ...ai, text: '가'.repeat(80000) }).success).toBe(true)
  expect(TerminalQuickCommand.safeParse({ ...ai, text: '가'.repeat(88000) }).success).toBe(false)
  expect(TerminalQuickCommand.safeParse({ ...ai, text: '"'.repeat(131072) }).success).toBe(false)
})
