import { test, expect } from 'vitest'
import { commandTrigger, matchingCommands, completeCommand } from '../src/agent/command-completion.js'

test('Codex 스킬은 달러 기호를 쓰고 환경 변수와 경로는 건드리지 않는다', () => {
  for (const text of ['$HOME', '$5', '$(pwd)', 'a/b', 'run /tmp/x', 'https://example.com'])
    expect(commandTrigger(text, text.length, true)).toBeUndefined()
  const text = '검토 $review 다음 문장'
  const trigger = commandTrigger(text, 6, true)!
  const skill = { name: 'review', kind: 'skill' } as const
  expect(matchingCommands([skill, { name: 'review', kind: 'command' }, { ...skill, mcp: true }], trigger)).toEqual([
    skill,
  ])
  expect(completeCommand(text, trigger, skill, true)).toEqual({ text, caret: 11 })
})
test('한글 검색어를 정규화하고 앞뒤에 있는 글을 보존한다', () => {
  const text = '여기 /검토 다음'
  const trigger = commandTrigger(text, 5, false)!
  const skill = { kind: 'skill', name: 'ui', displayName: '검토'.normalize('NFD') } as const
  expect(matchingCommands([skill], trigger)).toEqual([skill])
  expect(completeCommand(text, trigger, skill, false).text).toBe('여기 /ui 다음')
})
