import { expect, test } from 'vitest'
import { parseUsage } from '../src/usage.js'
import { UnexpectedOrcaResponse } from '../src/expect-shape.js'

// Shape of accounts.list as seen in the probe (spikes/settings-probe). Emails are replaced with test values.
const raw = (rateLimits: Record<string, unknown>) => ({
  claude: { accounts: [{ email: 'someone@example.com' }], activeAccountId: null },
  codex: { accounts: [], systemDefault: { hasAuth: true, email: 'someone@example.com', providerAccountId: 'p' } },
  rateLimits,
})
const weekly = { usedPercent: 23, windowMinutes: 10080, resetsAt: 1798066800000, resetDescription: 'Thu 8:00 AM' }

test('an ok engine carries its plan and windows', () => {
  const r = parseUsage(
    raw({
      claude: {
        provider: 'claude',
        session: null,
        weekly,
        monthly: null,
        status: 'ok',
        error: null,
        planType: 'max_20x',
        updatedAt: 5,
      },
    }),
  )
  expect(r).toEqual([
    {
      engine: 'claude',
      status: 'ok',
      plan: 'max_20x',
      updatedAt: 5,
      windows: [{ kind: 'weekly', usedPercent: 23, resetsAt: 1798066800000, resetText: 'Thu 8:00 AM' }],
    },
  ])
})

test('also carries the session and monthly windows, in order', () => {
  const r = parseUsage(
    raw({
      codex: {
        provider: 'codex',
        session: { usedPercent: 28.4, windowMinutes: 300, resetsAt: 1 },
        weekly,
        monthly: weekly,
        status: 'ok',
        updatedAt: 1,
      },
    }),
  )
  expect(r[0]!.windows.map((w) => w.kind)).toEqual(['session', 'weekly', 'monthly'])
  expect(r[0]!.windows[0]).toEqual({ kind: 'session', usedPercent: 28.4, resetsAt: 1 })
})

test('carries Antigravity usage separately from Gemini CLI', () => {
  const r = parseUsage(
    raw({
      gemini: { provider: 'gemini', session: null, weekly: null, updatedAt: 0, error: null, status: 'unavailable' },
      antigravity: {
        provider: 'antigravity',
        session: { usedPercent: 25, windowMinutes: 300, resetsAt: 1, resetDescription: null },
        weekly: { usedPercent: 17, windowMinutes: 10080, resetsAt: 2, resetDescription: null },
        buckets: [],
        status: 'ok',
        updatedAt: 3,
      },
    }),
  )
  expect(r.map((e) => e.engine)).toEqual(['antigravity', 'gemini'])
  expect(r[0]!.windows).toEqual([
    { kind: 'session', usedPercent: 25, resetsAt: 1 },
    { kind: 'weekly', usedPercent: 17, resetsAt: 2 },
  ])
})

test('error and unavailable engines carry only the error, and updatedAt 0 is left out', () => {
  const r = parseUsage(
    raw({
      codex: {
        provider: 'codex',
        session: null,
        weekly: null,
        updatedAt: 9,
        error: 'GET … failed: 401 Unauthorized',
        status: 'error',
      },
      gemini: { provider: 'gemini', session: null, weekly: null, updatedAt: 0, error: null, status: 'unavailable' },
      opencodeGo: { provider: 'opencode-go', status: 'unavailable' },
    }),
  )
  expect(r).toEqual([
    { engine: 'codex', status: 'error', error: 'GET … failed: 401 Unauthorized', updatedAt: 9, windows: [] },
    { engine: 'gemini', status: 'unavailable', windows: [] },
  ])
})

test('an unknown status is an error that carries the method name', () => {
  expect(() => parseUsage(raw({ claude: { provider: 'claude', status: 'weird' } }))).toThrow(UnexpectedOrcaResponse)
  expect(() => parseUsage(raw({ claude: { provider: 'claude', status: 'weird' } }))).toThrow(/accounts\.list/)
})

test('the result has no account info', () => {
  const r = parseUsage(
    raw({ claude: { provider: 'claude', session: null, weekly, status: 'ok', planType: 'pro', updatedAt: 1 } }),
  )
  expect(JSON.stringify(r)).not.toContain('@')
  expect(JSON.stringify(r)).not.toContain('providerAccountId')
})

test('masks emails in error messages', () => {
  const r = parseUsage(
    raw({
      codex: { provider: 'codex', status: 'error', error: 'token for someone@example.com expired', session: null },
    }),
  )
  expect(r[0]!.error).toBe('token for <email> expired')
})

test('skips the null usage of a provider that is not logged in and shows other providers', () => {
  expect(parseUsage(raw({ claude: null, codex: null, antigravity: null, gemini: null }))).toEqual([])
  expect(parseUsage(raw({ claude: null, codex: { status: 'ok', weekly }, antigravity: null }))).toEqual([
    {
      engine: 'codex',
      status: 'ok',
      windows: [{ kind: 'weekly', usedPercent: 23, resetsAt: 1798066800000, resetText: 'Thu 8:00 AM' }],
    },
  ])
})
