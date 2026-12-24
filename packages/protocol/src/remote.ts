import * as z from 'zod'

/** 외부 접속(폰) 상태. 로컬 화면의 설정 대화상자가 읽는다. */
export type RemoteStatus = {
  enabled: boolean
  /** 폰이 여는 https 주소(Tailscale). */
  url?: string
  /** 외부 전용 로컬 포트. */
  port?: number
  tailscale: 'ok' | 'missing' | 'error'
  error?: string
  keepPhoneSize: boolean
  restoreMinutes: number
}

/** 일회용 기기 등록 코드. */
export type PairCode = { code: string; expiresAt: number; url?: string }

export type DeviceSummary = { id: string; name: string; createdAt: number; lastSeenAt?: number }

/** 이 화면이 누구인가: 로컬(맥북 창) 또는 등록한 기기. */
export type WhoAmI = {
  kind: 'local' | 'device'
  deviceName?: string
  /** 기기에만: 폰 크기 터미널을 떠난 뒤 복원까지(분)와 유지 설정. 화면의 안내 문구에 쓴다. */
  keepPhoneSize?: boolean
  restoreMinutes?: number
  /** 기기에만: 서버가 지원하는 API 버전(API_VERSION). 앱은 따로 설치하므로 맞는지 확인한다. */
  appApi?: number
}

export const RemoteSettingsPatch = z
  .object({
    enabled: z.boolean(),
    keepPhoneSize: z.boolean(),
    restoreMinutes: z.number().int().min(1).max(120),
  })
  .partial()
  .strict()
export type RemoteSettingsPatch = z.infer<typeof RemoteSettingsPatch>

/** 코드는 혼동 글자(0·1·O·I) 없는 대문자·숫자 8자. */
export const ClaimRequest = z.object({
  code: z.string().regex(/^[A-HJ-NP-Z2-9]{8}$/),
  name: z.string().trim().min(1).max(60),
  /** 네이티브 앱. 쿠키 대신 본문으로 기기 토큰을 받는다. */
  client: z.literal('app').optional(),
})
export type ClaimRequest = z.infer<typeof ClaimRequest>

/** 앱 등록의 답. 토큰은 폰의 안전한 저장소에만 둔다. */
export type AppPaired = WhoAmI & { token: string }

/** 서버 → 로컬 화면 */
export type RemoteServerMessage = { v: 1; type: 'devices.changed'; devices: DeviceSummary[] }
