import { test, expect } from 'vitest'
import { commandTrigger, matchingCommands, completeCommand } from '../src/agent/command-completion.js'

test('Codex skills use a dollar sign, and environment variables and paths are left alone', () => {
  for (const text of ['$HOME', '$5', '$(pwd)', 'a/b', 'run /tmp/x', 'https://example.com'])
    expect(commandTrigger(text, text.length, true)).toBeUndefined()
  const text = 'do $review next text'
  const trigger = commandTrigger(text, 6, true)!
  const skill = { name: 'review', kind: 'skill' } as const
  expect(matchingCommands([skill, { name: 'review', kind: 'command' }, { ...skill, mcp: true }], trigger)).toEqual([
    skill,
  ])
  expect(completeCommand(text, trigger, skill, true)).toEqual({ text, caret: 11 })
})
test('normalizes a Korean query and preserves the text around it', () => {
  const text = '여기 /검토 다음'
  const trigger = commandTrigger(text, 5, false)!
  const skill = { kind: 'skill', name: 'ui', displayName: '검토'.normalize('NFD') } as const
  expect(matchingCommands([skill], trigger)).toEqual([skill])
  expect(completeCommand(text, trigger, skill, false).text).toBe('여기 /ui 다음')
})
