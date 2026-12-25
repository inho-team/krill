import { getDomain } from 'tldts'
import { BrowserError, parseAddress } from './browser-url.js'

/**
 * 로그인을 함께 쓰는 범위. 쿠키는 하위 주소끼리 나누므로 등록 도메인(`app.example.co.kr` → `example.co.kr`)으로 본다.
 * `co.kr`이나 `github.io`처럼 남과 함께 쓰는 이름이면 없다.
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
    // 아래에서 같은 말로 알린다.
  }
  if (site) return site
  throw new BrowserError(
    'bad_request',
    `로그인을 부탁할 사이트가 아니다: ${text.slice(0, 200)}. example.com처럼 적는다.`,
  )
}
