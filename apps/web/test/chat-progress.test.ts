import { test, expect } from 'vitest'
import { firstMissed } from '../src/agent/ChatProgress.js'

test('마지막 답변이 늘거나 이전 행이 사라지면 처음 놓친 답부터 표시한다', () => {
  const answer = { id: 'a', sequence: 10, kind: 'assistant', revision: 1, text: 'A longer answer' } as const
  const turn = { id: 't', sequence: 11, kind: 'turn', revision: 1 } as const
  const user = { id: 'b', sequence: 12, kind: 'user', revision: 1 } as const
  const rows = [answer, turn, user]
  expect(firstMissed(rows, { id: 'b', revision: 1, writer: { id: 'a', size: 3 } })).toBe('a')
  expect(firstMissed(rows, { id: 'gone', revision: 1, sequence: 9 })).toBe('a')
  expect(firstMissed(rows, { id: 'a', revision: 1 })).toBe('b')
  expect(firstMissed(rows, { id: 'b', revision: 1 })).toBeUndefined()
})
