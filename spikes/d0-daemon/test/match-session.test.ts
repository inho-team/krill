import { expect, test } from 'vitest'
import { matchSession } from '../src/match-session.js'

const saved = { id: 'a', hostPid: 10, ptyId: 1, pid: 100 }
const live = { ptyId: 1, pid: 100, cols: 80, rows: 24, isAlive: true }

test('meta를 주지 않는 옛 호스트에서도 같은 셸을 찾는다', () => {
  expect(matchSession(saved, [live], 10)).toBe(live)
})
test('다른 호스트·다른 셸·다른 meta는 같은 세션이 아니다', () => {
  expect(matchSession(saved, [live], 11)).toBeUndefined()
  expect(matchSession(saved, [{ ...live, pid: 101 }], 10)).toBeUndefined()
  expect(matchSession(saved, [{ ...live, meta: '{"sessionId":"b"}' }], 10)).toBeUndefined()
})
