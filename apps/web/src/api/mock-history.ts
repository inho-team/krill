import type { PitterClient } from './client.js'
import { historyProviders } from '@pitter/protocol'

export function mockHistory(): PitterClient['settings']['history'] {
  const states = new Map<string, boolean>()
  return async (id, q) => {
    if (q.op === 'stats')
      return {
        stats: {
          totalAgentsSpawned: id === 'mini' ? 12 : 147,
          totalAgentTimeMs: 168420000,
          totalPRsCreated: 19,
          firstEventAt: Date.now() - 86400000 * 80,
        },
      }
    const key = id + ':' + q.provider
    if (q.op === 'track') states.set(key, q.enabled)
    const enabled = states.get(key) ?? q.provider !== 'muse'
    const report = { enabled, updated: Date.now(), scanning: false, failed: false }
    if (!enabled || q.op !== 'read') return { report }
    const claude = q.provider === 'claude'
    const n = q.range === 'all' ? 120 : parseInt(q.range)
    const factor = (historyProviders.indexOf(q.provider) + 1) * (q.scope === 'all' ? 2 : 1) * (id === 'mini' ? 2 : 1)
    const counts = (k: number) => ({
      total: k * 1000,
      input: k * 500,
      output: k * 200,
      read: k * (claude ? 200 : 300),
      write: claude ? k * 100 : 0,
      reasoning: claude ? 0 : k * 80,
    })
    const daily = Array.from({ length: n }, (_, i) => ({
      day: new Date(Date.now() - (n - i - 1) * 86400000).toISOString().slice(0, 10),
      ...counts(factor * (2 + ((i * 13) % 17))),
    }))
    const k = daily.reduce((s, d) => s + d.total, 0) / 1000
    const totals = {
      ...counts(k),
      sessions: n,
      actions: n * 6,
      cost: q.provider === 'muse' ? null : k * 0.013,
      partial: q.provider === 'codex',
      inferred: false,
    }
    const model = { claude: 'Claude Sonnet', codex: 'GPT-5', opencode: 'OpenCode Zen', muse: 'Muse' }[q.provider]
    return {
      report: {
        ...report,
        snapshot: {
          summary: { ...totals, cacheReuseRate: claude ? 2 / 7 : null, zeroCacheReadTurns: claude ? n : null },
          daily,
          models: [{ ...totals, label: model }],
          projects: [{ ...totals, label: 'Demo' }],
          recent: daily
            .slice(-10)
            .reverse()
            .map((d) => ({
              ...d,
              actions: 6,
              at: d.day + 'T08:00:00Z',
              minutes: 25,
              project: 'Demo',
              branch: claude ? 'main' : null,
              model,
            })),
        },
      },
    }
  }
}
