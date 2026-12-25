import type { AgentCommand, CallTarget } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { asking, suggestions } from '../src/state/suggest'

const people: CallTarget[] = [
  { kind: 'team', id: 't', name: '백엔드 팀', detail: '민수' },
  { kind: 'member', id: 'a', name: '민수', detail: '검토', ambiguous: true },
]
const commands: AgentCommand[] = [
  { kind: 'command', name: 'clear' },
  { kind: 'skill', name: 'my-test', description: '시험' },
  { kind: 'skill', name: 'test-run' },
]
const find = (text: string, codex = false) => suggestions(text, text.length, { people, commands, codex })

test('/ 뒤에 쓴 글이 들어간 스킬을 보여 주고 고르면 넣는다', () => {
  expect(find('/').map((s) => s.label)).toEqual(['/clear', '/my-test', '/test-run'])
  expect(find('/test').map((s) => s.label)).toEqual(['/test-run', '/my-test'])
  expect(find('/test')[0]!.next).toEqual({ text: '/test-run ', caret: 10 })
  // codex의 스킬은 $로 부른다.
  expect(find('/test', true)[0]!.next.text).toBe('$test-run ')
})

test('@로 팀과 에이전트를 찾고, 같은 이름은 고를 수 없다', () => {
  expect(find('이거 @백')[0]!.next.text).toBe('이거 @백엔드 팀 ')
  expect(find('@민수')).toMatchObject([{ kind: 'member', blocked: 'ambiguous' }])
})

test('커서가 / 나 @ 뒤에 없으면 찾지 않는다', () => {
  expect(asking('/test 하자', 7, false)).toBeUndefined()
  expect(asking('a@b', 3, false)).toBeUndefined()
  expect(asking('/test', -1, false)).toBeUndefined()
})
