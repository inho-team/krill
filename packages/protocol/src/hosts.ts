import * as z from 'zod'

export const HostSummary = z.object({
  id: z.string(),
  name: z.string(),
  isLocal: z.boolean(),
  state: z.enum(['connecting', 'connected', 'disconnected']),
  appVersion: z.string().optional(),
  verified: z.boolean().optional(),
  reason: z.string().optional(),
  retryAt: z.number().optional(),
  /** 연결 확인(status.get) 왕복 시간(ms). */
  latencyMs: z.number().optional(),
  /** 이 기기에 붙인 krill 데몬. 없으면 붙이지 않은 것이다. */
  daemon: z
    .object({
      state: z.enum(['connecting', 'connected', 'disconnected']),
      reason: z.enum(['unreachable', 'unauthorized']).optional(),
    })
    .optional(),
})
export type HostSummary = z.infer<typeof HostSummary>

export const AddHostRequest = z.object({ name: z.string().trim().min(1).max(64), pairingCode: z.string().min(1) })
export type AddHostRequest = z.infer<typeof AddHostRequest>
