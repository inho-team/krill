import { usageHistory } from './usage-history.js'
import type { EngineUsage, UsageWindow } from '@pitter/protocol'
import * as z from 'zod'
import { expectShape } from './expect-shape.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const METHOD = 'accounts.list'
const ENGINES = ['claude', 'codex', 'antigravity', 'gemini'] as const

const WindowShape = z
  .object({
    usedPercent: z.number(),
    resetsAt: z.number().nullish(),
    resetDescription: z.string().nullish(),
  })
  .passthrough()
const LimitShape = z
  .object({
    status: z.enum(['ok', 'unavailable', 'error']),
    session: WindowShape.nullish(),
    weekly: WindowShape.nullish(),
    monthly: WindowShape.nullish(),
    planType: z.string().nullish(),
    error: z.string().nullish(),
    updatedAt: z.number().nullish(),
  })
  .passthrough()
// The account list (which includes emails) is not read. Only rateLimits is used.
const OptionalLimit = LimitShape.nullish()
const AccountsShape = z
  .object({
    rateLimits: z
      .object({ claude: OptionalLimit, codex: OptionalLimit, antigravity: OptionalLimit, gemini: OptionalLimit })
      .passthrough(),
  })
  .passthrough()

// Provider error messages may contain the account email, so it is masked (not left on screen or in logs).
const redact = (text: string) => text.replace(/[^\s@<>()"']{1,64}@[^\s@<>()"']{1,255}\.[A-Za-z]{2,63}/g, '<email>')

function toWindow(kind: UsageWindow['kind'], w: z.infer<typeof WindowShape>): UsageWindow {
  return {
    kind,
    usedPercent: w.usedPercent,
    ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}),
    ...(w.resetDescription ? { resetText: w.resetDescription } : {}),
  }
}

/** Converts the orca accounts.list response into usage per engine. Engines missing from rateLimits are left out. */
export function parseUsage(raw: unknown): EngineUsage[] {
  const { rateLimits } = expectShape(METHOD, raw, AccountsShape)
  const out: EngineUsage[] = []
  for (const engine of ENGINES) {
    const l = rateLimits[engine]
    if (!l) continue
    const windows: UsageWindow[] = []
    for (const kind of ['session', 'weekly', 'monthly'] as const) {
      const w = l[kind]
      if (w) windows.push(toWindow(kind, w))
    }
    out.push({
      engine,
      status: l.status,
      ...(l.planType ? { plan: l.planType } : {}),
      ...(l.error ? { error: redact(l.error) } : {}),
      ...(l.updatedAt ? { updatedAt: l.updatedAt } : {}),
      windows,
    })
  }
  return out
}

export const orcaUsage = {
  history: usageHistory,
  /** With refresh, orca asks the provider for usage again (slow). Otherwise it is the last value orca has. */
  get: async (conn: OrcaConnection, opts: { refresh?: boolean } = {}): Promise<EngineUsage[]> =>
    parseUsage(await callOrca(conn, METHOD, { refreshUsage: opts.refresh === true }, z.unknown())),
}
export type OrcaUsage = typeof orcaUsage
