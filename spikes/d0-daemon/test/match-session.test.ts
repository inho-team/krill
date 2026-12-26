import { expect, test } from 'vitest'
import { matchSession } from '../src/match-session.js'

const saved = { id: 'a', hostPid: 10, ptyId: 1, pid: 100 }
const live = { ptyId: 1, pid: 100, cols: 80, rows: 24, isAlive: true }

test('finds the same shell even on an old host that gives no meta', () => {
  expect(matchSession(saved, [live], 10)).toBe(live)
})
test('a different host, shell or meta is not the same session', () => {
  expect(matchSession(saved, [live], 11)).toBeUndefined()
  expect(matchSession(saved, [{ ...live, pid: 101 }], 10)).toBeUndefined()
  expect(matchSession(saved, [{ ...live, meta: '{"sessionId":"b"}' }], 10)).toBeUndefined()
})
