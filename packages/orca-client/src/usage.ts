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
// 계정 목록(이메일 포함)은 읽지 않는다. rateLimits만 본다.
const OptionalLimit = LimitShape.nullish()
const AccountsShape = z
  .object({
    rateLimits: z
      .object({ claude: OptionalLimit, codex: OptionalLimit, antigravity: OptionalLimit, gemini: OptionalLimit })
      .passthrough(),
  })
  .passthrough()

// 공급자 오류 문구에 계정 이메일이 섞일 수 있어 가린다(화면·로그에 남기지 않는다).
const redact = (text: string) => text.replace(/[^\s@<>()"']{1,64}@[^\s@<>()"']{1,255}\.[A-Za-z]{2,63}/g, '<email>')

function toWindow(kind: UsageWindow['kind'], w: z.infer<typeof WindowShape>): UsageWindow {
  return {
    kind,
    usedPercent: w.usedPercent,
    ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}),
    ...(w.resetDescription ? { resetText: w.resetDescription } : {}),
  }
}

/** orca accounts.list 응답을 엔진별 사용량으로 바꾼다. rateLimits에 없는 엔진은 뺀다. */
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
  /** refresh면 orca가 공급자에 사용량을 다시 묻는다(느리다). 아니면 orca가 가진 마지막 값. */
  get: async (conn: OrcaConnection, opts: { refresh?: boolean } = {}): Promise<EngineUsage[]> =>
    parseUsage(await callOrca(conn, METHOD, { refreshUsage: opts.refresh === true }, z.unknown())),
}
export type OrcaUsage = typeof orcaUsage
