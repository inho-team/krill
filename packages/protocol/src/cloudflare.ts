import { z } from 'zod'

/** Cloudflare publishing state (design 6.2: Access in front of a Tunnel). For the tunnel token, only whether it is saved. */
export type CloudflareState = 'off' | 'missing' | 'starting' | 'ok' | 'error'
export type CloudflareStatus = {
  enabled: boolean
  /** The public host name that the phone opens (for example krill.example.com). */
  hostname?: string
  /** Cloudflare One team name (<team>.cloudflareaccess.com). */
  team?: string
  /** AUD tag of the Access application. */
  aud?: string
  tokenSet: boolean
  state: CloudflareState
  error?: string
  /** When on, https://<hostname>. */
  url?: string
  /** The local port that the tunnel service should point to. */
  port?: number
}

const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/** Without https:// and the slashes at the end. Checks the end only, so a long run of slashes costs nothing extra. */
function bare(v: string): string {
  let end = v.length
  while (v[end - 1] === '/') end--
  return v.slice(0, end).replace(/^https?:\/\//, '')
}

/** Even if https:// or a trailing / is pasted, only the host name is kept. */
export function normalizeHostname(v: string): string {
  return bare(v.trim().toLowerCase())
}

export const CloudflarePatch = z
  .object({
    enabled: z.boolean(),
    hostname: z.string().transform(normalizeHostname).pipe(z.string().regex(HOST)),
    team: z
      .string()
      .trim()
      .toLowerCase()
      .transform((v) => bare(v).replace(/\.cloudflareaccess\.com$/, ''))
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

/** Name of the first wrong field in a failed validation (the screen shows which field it is). */
export function cloudflareIssue(error: z.ZodError): string | undefined {
  const k = error.issues[0]?.path[0]
  return typeof k === 'string' ? k : undefined
}
