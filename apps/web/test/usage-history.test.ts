import { expect, test } from 'vitest'
import type { HistorySnapshot } from '@pitter/protocol'
import { combineUsage } from '../src/settings/UsageHistory.js'

function snapshot(cost: number | null, partial = false): HistorySnapshot {
  const tokens = { total: 140, read: 20, input: 100, write: 0, output: 20, reasoning: 10 }
  return {
    summary: {
      ...tokens,
      actions: 20,
      sessions: 2,
      cost,
      partial,
      inferred: false,
      cacheReuseRate: null,
      zeroCacheReadTurns: null,
    },
    daily: [{ ...tokens, day: '2026-12-25' }],
    models: [],
    projects: [],
    recent: [],
  }
}
test('같은 날짜를 합치고 추론과 읽기 토큰을 중복 집계하지 않는다', () => {
  expect(combineUsage([snapshot(2), snapshot(3)])).toMatchObject({
    total: 280,
    reasoning: 20,
    read: 40,
    cost: 5,
    partial: false,
    days: [['2026-12-25', 280]],
  })
})
test('가격 미제공, 일부 미집계와 실제 0달러를 구분한다', () => {
  expect(combineUsage([snapshot(null)]).cost).toBeNull()
  expect(combineUsage([snapshot(0)])).toMatchObject({ cost: 0, partial: false })
  expect(combineUsage([snapshot(1), snapshot(null)])).toMatchObject({ cost: 1, partial: true })
  expect(combineUsage([snapshot(1, true)])).toMatchObject({ cost: 1, partial: true })
})
