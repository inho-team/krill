import * as z from 'zod'

export const HostSummary = z.object({
  id: z.string(),
  name: z.string(),
  isLocal: z.boolean(),
  state: z.enum(['connecting', 'connected', 'disconnected']),
  terminalLaunch: z.enum(['submit', 'draft-and-submit']).optional(),
  terminalHost: z.enum(['posix', 'windows', 'cmd']).optional(),
  appVersion: z.string().optional(),
  verified: z.boolean().optional(),
  reason: z.string().optional(),
  retryAt: z.number().optional(),
  /** 연결 확인(status.get) 왕복 시간(ms). */
  latencyMs: z.number().optional(),
  /** 이 기기에 붙인 Pitter 데몬. 없으면 붙이지 않은 것이다. */
  daemon: z
    .object({
      state: z.enum(['connecting', 'connected', 'disconnected']),
      reason: z.enum(['unreachable', 'unauthorized']).optional(),
      /**
       * manual은 여기서 바꿀 수 없어 그 기기에서 다시 설치해야 하는 데몬이다.
       * app_older는 이 앱에 든 데몬이 지금 도는 것보다 오래돼 앱을 먼저 올려야 하는 상태다.
       */
      update: z.enum(['available', 'updating', 'manual', 'app_older']).optional(),
      /** 터미널을 맡지 않는 화면 전용 데몬이면 `false`. 그 기기의 새 터미널은 orca가 만든다. */
      terminals: z.literal(false).optional(),
      /** 화면 모듈이 있는 데몬의 상태. 켜짐은 데몬이 알려 준 값만 보인다. */
      screen: z
        .object({
          enabled: z.boolean(),
          permission: z.object({ screen: z.boolean(), input: z.boolean() }).optional(),
        })
        .optional(),
    })
    .optional(),
})
export type HostSummary = z.infer<typeof HostSummary>

export const AddHostRequest = z.object({ name: z.string().trim().min(1).max(64), pairingCode: z.string().min(1) })
export type AddHostRequest = z.infer<typeof AddHostRequest>
