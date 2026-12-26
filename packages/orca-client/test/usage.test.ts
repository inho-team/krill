import { expect, test } from 'vitest'
import { parseUsage } from '../src/usage.js'
import { UnexpectedOrcaResponse } from '../src/expect-shape.js'

// 탐사(spikes/settings-probe)로 본 accounts.list 모양. 이메일 자리는 시험용 값.
const raw = (rateLimits: Record<string, unknown>) => ({
  claude: { accounts: [{ email: 'someone@example.com' }], activeAccountId: null },
  codex: { accounts: [], systemDefault: { hasAuth: true, email: 'someone@example.com', providerAccountId: 'p' } },
  rateLimits,
})
const weekly = { usedPercent: 23, windowMinutes: 10080, resetsAt: 1798066800000, resetDescription: 'Thu 8:00 AM' }

test('ok 엔진은 요금제와 창을 싣는다', () => {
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

test('session·monthly 창도 순서대로 싣는다', () => {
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

test('Antigravity 사용량을 Gemini CLI와 따로 싣는다', () => {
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

test('error·unavailable 엔진은 오류만 싣고 updatedAt 0은 뺀다', () => {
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

test('모르는 status는 메서드 이름을 담은 오류', () => {
  expect(() => parseUsage(raw({ claude: { provider: 'claude', status: 'weird' } }))).toThrow(UnexpectedOrcaResponse)
  expect(() => parseUsage(raw({ claude: { provider: 'claude', status: 'weird' } }))).toThrow(/accounts\.list/)
})

test('결과에 계정 정보가 없다', () => {
  const r = parseUsage(
    raw({ claude: { provider: 'claude', session: null, weekly, status: 'ok', planType: 'pro', updatedAt: 1 } }),
  )
  expect(JSON.stringify(r)).not.toContain('@')
  expect(JSON.stringify(r)).not.toContain('providerAccountId')
})

test('오류 문구 속 이메일은 가린다', () => {
  const r = parseUsage(
    raw({
      codex: { provider: 'codex', status: 'error', error: 'token for someone@example.com expired', session: null },
    }),
  )
  expect(r[0]!.error).toBe('token for <email> expired')
})

test('로그인하지 않은 공급자의 null 사용량은 건너뛰고 다른 공급자는 표시한다', () => {
  expect(parseUsage(raw({ claude: null, codex: null, antigravity: null, gemini: null }))).toEqual([])
  expect(parseUsage(raw({ claude: null, codex: { status: 'ok', weekly }, antigravity: null }))).toEqual([
    {
      engine: 'codex',
      status: 'ok',
      windows: [{ kind: 'weekly', usedPercent: 23, resetsAt: 1798066800000, resetText: 'Thu 8:00 AM' }],
    },
  ])
})
