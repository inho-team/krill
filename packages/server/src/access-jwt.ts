// Cloudflare Access 애플리케이션 토큰(Cf-Access-Jwt-Assertion) 검증.
// Cloudflare 문서: RS256 서명, 공개키는 https://<팀>.cloudflareaccess.com/cdn-cgi/access/certs,
// iss는 팀 주소와 정확히 같고 aud에 애플리케이션 AUD 태그가 있어야 하며 exp·nbf를 확인한다.
import { createPublicKey, verify as verifySig, type JsonWebKey, type KeyObject } from 'node:crypto'

const SKEW = 60
const CACHE_SEC = 600
const REFETCH_SEC = 60
const FETCH_TIMEOUT_MS = 10_000

export type AccessVerifier = { verify(jwt: string | undefined): Promise<boolean> }

export function accessIssuer(team: string): string {
  return `https://${team}.cloudflareaccess.com`
}

export function createAccessVerifier(opts: {
  team: string
  aud: string
  fetch?: typeof fetch
  /** 초 단위 현재 시각(시험용). */
  now?: () => number
}): AccessVerifier {
  const iss = accessIssuer(opts.team)
  const certsUrl = `${iss}/cdn-cgi/access/certs`
  const doFetch = opts.fetch ?? fetch
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000))
  let keys = new Map<string, KeyObject>()
  let fetchedAt = -Infinity
  let pending: Promise<void> | undefined

  const load = () =>
    (pending ??= (async () => {
      fetchedAt = now()
      try {
        const r = await doFetch(certsUrl, { redirect: 'error', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
        if (!r.ok) return
        const body = (await r.json()) as { keys?: (JsonWebKey & { kid?: string })[] }
        const next = new Map<string, KeyObject>()
        for (const k of body.keys ?? []) {
          if (k.kty !== 'RSA' || typeof k.kid !== 'string') continue
          try {
            next.set(k.kid, createPublicKey({ key: k, format: 'jwk' }))
          } catch {
            // 읽지 못하는 키는 건너뛴다.
          }
        }
        keys = next
      } catch {
        // 받지 못하면 기존 키를 유지한다(검증은 그 키로만).
      }
    })().finally(() => (pending = undefined)))

  const keyFor = async (kid: string) => {
    const t = now()
    if (t - fetchedAt >= CACHE_SEC) await load()
    else if (!keys.has(kid) && t - fetchedAt >= REFETCH_SEC) await load()
    return keys.get(kid)
  }

  return {
    async verify(jwt) {
      try {
        return await check(jwt)
      } catch {
        // 어떤 입력도 예외가 되지 않게 한다(업그레이드 처리기가 죽지 않도록).
        return false
      }
    },
  }

  async function check(jwt: string | undefined): Promise<boolean> {
    if (!jwt) return false
    const parts = jwt.split('.')
    if (parts.length !== 3) return false
    const [h, p, s] = parts as [string, string, string]
    let header: { alg?: unknown; kid?: unknown }
    let claims: { iss?: unknown; aud?: unknown; exp?: unknown; nbf?: unknown }
    try {
      header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as typeof header
      claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as typeof claims
    } catch {
      return false
    }
    if (typeof header !== 'object' || header === null || typeof claims !== 'object' || claims === null) return false
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return false
    const key = await keyFor(header.kid)
    if (!key) return false
    if (!verifySig('RSA-SHA256', Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'))) return false
    if (claims.iss !== iss) return false
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (!aud.includes(opts.aud)) return false
    const t = now()
    if (typeof claims.exp !== 'number' || claims.exp + SKEW < t) return false
    if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf - SKEW > t)) return false
    return true
  }
}
