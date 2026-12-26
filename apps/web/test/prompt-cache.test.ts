import { expect, test } from 'vitest'
import { cacheCountdown, trackPromptIdle, earliestPromptIdle } from '../src/api/prompt-cache.js'
import { summary } from './fake-client.js'
const now = 1_790_000_000_000
test('starts when Claude finishes work and ignores title changes and duplicate notices', () => {
  const fresh = summary({ lastMessage: '', updatedAt: now, terminalId: 's1' })
  expect(earliestPromptIdle(trackPromptIdle([], [fresh], now))).toBeUndefined()
  const busy = { ...fresh, status: 'working' as const }
  const idle = trackPromptIdle([busy], [fresh], now)
  expect(earliestPromptIdle(idle)).toBe(now)
  const same = trackPromptIdle(idle, [{ ...fresh, updatedAt: now + 500, title: 'new' }], now + 500)
  expect(earliestPromptIdle(same)).toBe(now)
  const next = trackPromptIdle(same, [busy], now + 600)
  expect(earliestPromptIdle(next)).toBeUndefined()
  expect(earliestPromptIdle(trackPromptIdle(next, [fresh], now + 700))).toBe(now + 700)
  expect(trackPromptIdle(next, [], now + 800)).toEqual([])
})
test('a restored session checks the answer and time, and picks the earliest expiry in the worktree', () => {
  const restored = trackPromptIdle(
    [],
    [
      summary({ updatedAt: now - 10 }),
      summary({ sessionId: 't', terminalId: 't', done: true, lastMessage: '', updatedAt: now - 20 }),
      summary({ sessionId: 'other', agent: 'codex', updatedAt: now - 500 }),
      summary({ sessionId: 'waiting', status: 'attention', updatedAt: now - 600 }),
      summary({ sessionId: 'invalid', updatedAt: 1 }),
      summary({ sessionId: 'future', updatedAt: now + 90_000 }),
    ],
    now,
  )
  expect(restored.map((s) => s.promptIdleAt)).toEqual([now - 10, now - 20, undefined, undefined, undefined, undefined])
  expect(earliestPromptIdle(restored)).toBe(now - 20)
  expect(earliestPromptIdle(restored.map((s) => ({ ...s, status: 'unknown' })))).toBeUndefined()
})
test('rounds remaining seconds up at minute boundaries and separates the 1-minute warning from expiry', () => {
  expect(cacheCountdown(3_600_000)).toEqual({ state: 'active', label: '60:00' })
  expect(cacheCountdown(60_001)).toEqual({ state: 'active', label: '1:01' })
  expect(cacheCountdown(60_000)).toEqual({ state: 'warning', label: '1:00' })
  expect(cacheCountdown(1)).toEqual({ state: 'warning', label: '0:01' })
  expect(cacheCountdown(-1)).toEqual({ state: 'expired', label: '0:00' })
})
