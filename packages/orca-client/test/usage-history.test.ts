import { expect, test, vi } from 'vitest'
import { usageHistory } from '../src/usage-history.js'
import type { HistoryProvider } from '@pitter/protocol'
const send = vi.hoisted(() => vi.fn())
vi.mock('../src/rpc.js', () => ({ callOrca: send }))
const conn = {} as never
const scanState = { enabled: true, isScanning: false, lastScanCompletedAt: 100, lastScanError: null }
function reply(value: unknown) {
  send.mockImplementation(async (_conn, _method, _params, schema) => schema.parse(value))
}
async function read(provider: HistoryProvider) {
  const r = await usageHistory(conn, { op: 'read', provider, scope: 'orca', range: '7d' })
  if (!('report' in r)) throw new Error()
  return r.report
}
test.each(['claude', 'codex', 'opencode', 'muse'] as const)(
  'normalizes %s usage and leaves out unneeded session info',
  async (provider) => {
    const tokens =
      provider === 'claude'
        ? { inputTokens: 50, outputTokens: 20, cacheReadTokens: 20, cacheWriteTokens: 10, turns: 7 }
        : {
            inputTokens: 80,
            outputTokens: 20,
            cachedInputTokens: 30,
            reasoningOutputTokens: 5,
            totalTokens: 100,
            events: 7,
          }
    const totals = { ...tokens, sessions: 1, estimatedCostUsd: 1.234, hasUnpricedModels: true }
    reply({
      scanState,
      summary: { ...totals, range: '7d', scope: 'orca' },
      daily: [{ ...tokens, day: '2026-01-01' }],
      modelBreakdown: [{ ...totals, label: 'M' }],
      projectBreakdown: [{ ...totals, label: '/Users/private/repo' }],
      recentSessions: [
        {
          ...tokens,
          sessionId: 'private',
          projectLabel: 'repo',
          model: 'M',
          lastActiveAt: '2026-01-01T12:00:00Z',
          durationMinutes: 3,
        },
      ],
    })
    const r = await read(provider)
    expect(send).toHaveBeenLastCalledWith(
      conn,
      'usage.call',
      {
        method: (provider === 'opencode' ? 'openCode' : provider) + 'Usage:getSnapshot',
        params: { scope: 'orca', range: '7d', limit: 10 },
      },
      expect.anything(),
    )
    expect(r.snapshot?.summary).toMatchObject({
      input: 50,
      total: 100,
      actions: 7,
      cost: provider === 'muse' ? null : 1.234,
      partial: true,
    })
    expect(r.snapshot?.daily[0]?.total).toBe(100)
    expect(r.snapshot?.projects[0]?.label).toBe('repo')
    expect(JSON.stringify(r)).not.toContain('private')
  },
)
test('does not return history that is turned off, and distinguishes the query from the collection setting', async () => {
  reply({ scanState: { ...scanState, enabled: false }, summary: { sessions: 99 } })
  expect((await read('claude')).snapshot).toBeUndefined()
  reply(scanState)
  await usageHistory(conn, { op: 'track', provider: 'codex', enabled: true })
  expect(send.mock.calls.at(-1)?.[2]).toEqual({ method: 'codexUsage:setEnabled', params: { enabled: true } })
  await usageHistory(conn, { op: 'refresh', provider: 'codex' })
  expect(send.mock.calls.at(-1)?.[2]).toEqual({ method: 'codexUsage:refresh', params: { force: true } })
  reply({})
  expect(await usageHistory(conn, { op: 'stats' })).toEqual({ stats: null })
})
