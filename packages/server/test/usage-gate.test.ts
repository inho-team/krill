import type { EngineUsage } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { UsageGate } from '../src/workflows/usage-gate.js'

const claude = (weekly: number, session = 0, resetsAt?: number): EngineUsage[] => [
  {
    engine: 'claude',
    status: 'ok',
    windows: [
      { kind: 'weekly', usedPercent: weekly },
      { kind: 'session', usedPercent: session, ...(resetsAt ? { resetsAt } : {}) },
    ],
  },
]

test('passes or stops according to the setting, and does not block on unknown or old usage', () => {
  let now = 1_000
  const s = { alert80: true, handoff: true, stopAt50: false }
  const g = new UsageGate(
    () => s,
    () => now,
  )
  expect(g.allowance('h', 'claude')).toBe('ok')
  g.set('h', claude(50, 100, 5_000))
  expect(g.allowance('h', 'claude')).toBe('full')
  expect(g.allowance('h', 'codex')).toBe('ok')
  expect(g.allowance('other', 'claude')).toBe('ok')
  s.handoff = false
  expect(g.allowance('h', 'claude')).toBe('ok')
  s.stopAt50 = true
  expect(g.allowance('h', 'claude')).toBe('paused')
  s.handoff = true
  now = 5_001 // the 5-hour window was reset
  expect(g.allowance('h', 'claude')).toBe('paused')
  now += 16 * 60_000
  expect(g.allowance('h', 'claude')).toBe('ok')
})
