import { z } from 'zod'

/** Cloudflare 공개 상태(설계 6.2: Tunnel 앞에 Access). 터널 토큰은 저장했는지만 알린다. */
export type CloudflareState = 'off' | 'missing' | 'starting' | 'ok' | 'error'
export type CloudflareStatus = {
  enabled: boolean
  /** 폰이 여는 공개 호스트 이름(예: krill.example.com). */
  hostname?: string
  /** Cloudflare One 팀 이름(<팀>.cloudflareaccess.com). */
  team?: string
  /** Access 애플리케이션 AUD 태그. */
  aud?: string
  tokenSet: boolean
  state: CloudflareState
  error?: string
  /** 켜져 있을 때 https://<hostname>. */
  url?: string
  /** 터널 서비스가 가리킬 로컬 포트. */
  port?: number
}

const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/** https://나 끝의 /를 붙여 넣어도 호스트 이름만 남긴다. */
export function normalizeHostname(v: string): string {
  return v
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '')
}

export const CloudflarePatch = z
  .object({
    enabled: z.boolean(),
    hostname: z.string().transform(normalizeHostname).pipe(z.string().regex(HOST)),
    team: z
      .string()
      .trim()
      .toLowerCase()
      .transform((v) =>
        v
          .replace(/^https?:\/\//, '')
          .replace(/\/+$/, '')
          .replace(/\.cloudflareaccess\.com$/, ''),
      )
      .pipe(z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/)),
    aud: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{16,128}$/),
    token: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9+/=_-]{20,4096}$/),
  })
  .partial()
  .strict()
export type CloudflarePatch = z.input<typeof CloudflarePatch>

/** 검증 실패에서 처음 틀린 칸 이름(화면이 어느 칸인지 알린다). */
export function cloudflareIssue(error: z.ZodError): string | undefined {
  const k = error.issues[0]?.path[0]
  return typeof k === 'string' ? k : undefined
}
