// Verifies Cloudflare Access application tokens (Cf-Access-Jwt-Assertion).
// Cloudflare docs: RS256 signature, public keys at https://<team>.cloudflareaccess.com/cdn-cgi/access/certs,
// iss must equal the team address exactly, aud must contain the application AUD tag, and exp and nbf are checked.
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
  /** Current time in seconds (for tests). */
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
            // Skip keys that cannot be read.
          }
        }
        keys = next
      } catch {
        // If they cannot be fetched, keep the existing keys (and verify only with those).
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
        // No input may turn into an exception (so the upgrade handler does not die).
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
