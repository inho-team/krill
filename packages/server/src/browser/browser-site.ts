import { getDomain } from 'tldts'
import { BrowserError, parseAddress } from './browser-url.js'

/**
 * The scope that shares a sign-in. Subdomains share cookies, so this goes by the registered domain (`app.example.co.kr` → `example.co.kr`).
 * None for names shared with others, such as `co.kr` or `github.io`.
 */
export function siteOf(url: string): string | undefined {
  const u = URL.parse(url)
  if (!u || !/^https?:$/.test(u.protocol)) return undefined
  const host = u.hostname
  if (host === 'localhost' || host.endsWith('.localhost') || host.startsWith('[') || /^[\d.]+$/.test(host)) return host
  return getDomain(host, { allowPrivateDomains: true }) ?? undefined
}

export function parseSite(text: string): string {
  let site: string | undefined
  try {
    site = siteOf(parseAddress(text))
  } catch {
    // Reported below in the same words.
  }
  if (site) return site
  throw new BrowserError(
    'bad_request',
    `You cannot ask for a sign-in for this site: ${text.slice(0, 200)}. Write it like example.com.`,
  )
}
