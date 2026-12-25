import * as z from 'zod'

export const historyProviders = ['claude', 'codex', 'opencode', 'muse'] as const
export const historyRanges = ['7d', '30d', '90d', 'all'] as const
export type HistoryProvider = (typeof historyProviders)[number]
export type HistoryRange = (typeof historyRanges)[number]
const provider = z.enum(historyProviders)
export const HistoryQuery = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('stats') }),
  z.strictObject({ op: z.literal('read'), provider, range: z.enum(historyRanges), scope: z.enum(['orca', 'all']) }),
  z.strictObject({ op: z.literal('refresh'), provider }),
  z.strictObject({ op: z.literal('track'), provider, enabled: z.boolean() }),
])
export type HistoryQuery = z.infer<typeof HistoryQuery>
export type ActivityStats = {
  totalAgentsSpawned: number
  totalAgentTimeMs: number
  totalPRsCreated: number
  firstEventAt: number | null
}
export type TokenCounts = {
  input: number
  output: number
  read: number
  write: number
  reasoning: number
  total: number
}
export type UsageTotals = TokenCounts & {
  sessions: number
  actions: number
  cost: number | null
  partial: boolean
  inferred: boolean
}
export type HistorySnapshot = {
  summary: UsageTotals & { cacheReuseRate: number | null; zeroCacheReadTurns: number | null }
  daily: (TokenCounts & { day: string })[]
  models: (UsageTotals & { label: string })[]
  projects: (UsageTotals & { label: string })[]
  recent: (TokenCounts & {
    project: string
    model: string | null
    branch: string | null
    at: string
    minutes: number
    actions: number
  })[]
}
export type HistoryReport = {
  enabled: boolean
  scanning: boolean
  updated: number | null
  failed: boolean
  snapshot?: HistorySnapshot
}
export type HistoryResult = { stats: ActivityStats | null } | { report: HistoryReport }
