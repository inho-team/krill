import type { HistoryQuery, HistoryResult, HistoryProvider, TokenCounts } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const count = z.number().nonnegative()
const stats = z.object({
  totalAgentsSpawned: count,
  totalAgentTimeMs: count,
  totalPRsCreated: count,
  firstEventAt: count.nullable(),
})
const scan = z
  .object({
    enabled: z.boolean(),
    isScanning: z.boolean(),
    lastScanCompletedAt: count.nullable(),
    lastScanError: z.string().nullish(),
  })
  .transform((s) => ({
    enabled: s.enabled,
    scanning: s.isScanning,
    updated: s.lastScanCompletedAt,
    failed: !!s.lastScanError,
  }))
const prefixes = { claude: 'claudeUsage', codex: 'codexUsage', opencode: 'openCodeUsage', muse: 'museUsage' }
const text = z.string().transform(
  (value) =>
    value
      .replace(/[^\s@]+@[^\s@]+\.[a-z]+/gi, '<email>')
      .split(/[\\/]/)
      .filter(Boolean)
      .at(-1)
      ?.slice(0, 200) ?? '—',
)

function snapshot(provider: HistoryProvider) {
  const claude = provider === 'claude'
  const base = z.object({ inputTokens: count, outputTokens: count })
  const tokens = claude
    ? base.extend({ cacheReadTokens: count, cacheWriteTokens: count })
    : base.extend({ cachedInputTokens: count, reasoningOutputTokens: count, totalTokens: count })
  const normalize = (r: z.infer<typeof tokens>): TokenCounts =>
    'cacheReadTokens' in r
      ? {
          input: r.inputTokens,
          output: r.outputTokens,
          read: r.cacheReadTokens,
          write: r.cacheWriteTokens,
          reasoning: 0,
          total: r.inputTokens + r.outputTokens + r.cacheReadTokens + r.cacheWriteTokens,
        }
      : {
          input: Math.max(0, r.inputTokens - r.cachedInputTokens),
          output: r.outputTokens,
          read: r.cachedInputTokens,
          write: 0,
          reasoning: r.reasoningOutputTokens,
          total: r.totalTokens,
        }
  const active = tokens.extend({ turns: count.optional(), events: count.optional() })
  const totals = active.extend({
    sessions: count,
    estimatedCostUsd: count.nullish(),
    hasUnpricedModels: z.boolean().optional(),
    hasInferredPricing: z.boolean().optional(),
  })
  const actions = (r: z.infer<typeof active>) => count.parse(claude ? r.turns : r.events)
  const sum = (r: z.infer<typeof totals>) => ({
    ...normalize(r),
    sessions: r.sessions,
    actions: actions(r),
    cost: provider === 'muse' ? null : (r.estimatedCostUsd ?? null),
    partial: !!r.hasUnpricedModels,
    inferred: !!r.hasInferredPricing,
  })
  const rows = z.array(totals.extend({ label: text }).transform((r) => ({ ...sum(r), label: r.label })))
  return z.object({
    summary: totals
      .extend({
        range: z.string(),
        scope: z.string(),
        cacheReuseRate: count.nullish(),
        zeroCacheReadTurns: count.nullish(),
      })
      .transform((r) => ({
        ...sum(r),
        scope: r.scope,
        range: r.range,
        cacheReuseRate: r.cacheReuseRate ?? null,
        zeroCacheReadTurns: r.zeroCacheReadTurns ?? null,
      })),
    daily: z.array(
      tokens.extend({ day: z.string().regex(/^\d{4}-\d\d-\d\d$/) }).transform((r) => ({ ...normalize(r), day: r.day })),
    ),
    modelBreakdown: rows,
    projectBreakdown: rows,
    recentSessions: z.array(
      active
        .extend({
          projectLabel: text,
          branch: text.nullish(),
          model: text.nullable(),
          lastActiveAt: z.string(),
          durationMinutes: count,
        })
        .transform((r) => ({
          ...normalize(r),
          project: r.projectLabel,
          branch: r.branch ?? null,
          model: r.model,
          at: r.lastActiveAt,
          minutes: r.durationMinutes,
          actions: actions(r),
        })),
    ),
  })
}

export async function usageHistory(conn: OrcaConnection, q: HistoryQuery): Promise<HistoryResult> {
  if (q.op === 'stats') {
    const result = stats.safeParse(await callOrca(conn, 'stats.summary', undefined, z.unknown()))
    return { stats: result.success ? result.data : null }
  }
  const prefix = prefixes[q.provider]
  if (q.op !== 'read') {
    const action = q.op === 'track' ? 'setEnabled' : 'refresh'
    const params = q.op === 'track' ? { enabled: q.enabled } : { force: true }
    return {
      report: await callOrca(conn, 'usage.call', { method: prefix + ':' + action, params }, scan, {
        timeoutMs: q.op === 'refresh' ? 600000 : 30000,
      }),
    }
  }
  const raw = await callOrca(
    conn,
    'usage.call',
    { method: prefix + ':getSnapshot', params: { scope: q.scope, range: q.range, limit: 10 } },
    z.object({ scanState: scan }).passthrough(),
  )
  const report = raw.scanState
  if (!report.enabled) return { report }
  const {
    summary,
    daily,
    modelBreakdown: models,
    projectBreakdown: projects,
    recentSessions: recent,
  } = snapshot(q.provider).parse(raw)
  if (summary.range !== q.range || summary.scope !== q.scope)
    throw new Error('The response does not match the requested usage range.')
  return { report: { ...report, snapshot: { summary, daily, models, projects, recent: recent.slice(0, 10) } } }
}
