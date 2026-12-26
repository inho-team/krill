import type { AgentCommand, CallTarget } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { asking, suggestions } from '../src/state/suggest'

const people: CallTarget[] = [
  { kind: 'team', id: 't', name: '백엔드 팀', detail: '민수' },
  { kind: 'member', id: 'a', name: '민수', detail: '검토', ambiguous: true },
]
const commands: AgentCommand[] = [
  { kind: 'command', name: 'clear' },
  { kind: 'skill', name: 'my-test', description: 'test' },
  { kind: 'skill', name: 'test-run' },
]
const find = (text: string, codex = false) => suggestions(text, text.length, { people, commands, codex })

test('shows skills that contain the text typed after / and inserts the chosen one', () => {
  expect(find('/').map((s) => s.label)).toEqual(['/clear', '/my-test', '/test-run'])
  expect(find('/test').map((s) => s.label)).toEqual(['/test-run', '/my-test'])
  expect(find('/test')[0]!.next).toEqual({ text: '/test-run ', caret: 10 })
  // Skills in codex are called with $.
  expect(find('/test', true)[0]!.next.text).toBe('$test-run ')
})

test('finds teams and agents with @, and ones with the same name cannot be chosen', () => {
  expect(find('이거 @백')[0]!.next.text).toBe('이거 @백엔드 팀 ')
  expect(find('@민수')).toMatchObject([{ kind: 'member', blocked: 'ambiguous' }])
})

test('does not search when the cursor is not after / or @', () => {
  expect(asking('/test this', 7, false)).toBeUndefined()
  expect(asking('a@b', 3, false)).toBeUndefined()
  expect(asking('/test', -1, false)).toBeUndefined()
})
