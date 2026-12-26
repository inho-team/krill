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
test('merges the same dates without double counting reasoning and read tokens', () => {
  expect(combineUsage([snapshot(2), snapshot(3)])).toMatchObject({
    total: 280,
    reasoning: 20,
    read: 40,
    cost: 5,
    partial: false,
    days: [['2026-12-25', 280]],
  })
})
test('tells missing prices, partial totals and a real 0 dollars apart', () => {
  expect(combineUsage([snapshot(null)]).cost).toBeNull()
  expect(combineUsage([snapshot(0)])).toMatchObject({ cost: 0, partial: false })
  expect(combineUsage([snapshot(1), snapshot(null)])).toMatchObject({ cost: 1, partial: true })
  expect(combineUsage([snapshot(1, true)])).toMatchObject({ cost: 1, partial: true })
})
