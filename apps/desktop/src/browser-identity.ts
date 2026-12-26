// Browser info (User-Agent) reported to sites. The rules and site list follow orca (source: packages/orca-client/NOTICE.md).
import type { BrowserIdentity } from '@pitter/protocol'
import { release } from 'node:os'

type Metadata = {
  platform: string
  platformVersion: string
  architecture: string
  model: string
  mobile: boolean
  brands?: { brand: string; version: string }[]
  fullVersionList?: { brand: string; version: string }[]
  fullVersion?: string
}
export type UserAgent = { userAgent: string; userAgentMetadata: Metadata }

/** Google refuses login from a browser posing as another one. Report Electron as it is. */
const GOOGLE = ['accounts.google.com', 'accounts.youtube.com']
/** Gives a blank screen to requests that say Electron. The page's code does not check, so it is removed only from requests. */
const TEAMS = ['teams.microsoft.com', 'teams.live.com', 'teams.cloud.microsoft']
/** Blocks Electron even in frames embedded in other sites. */
const FRAMED = ['chase.com']
/** Blocks only when opened as a page. Ad frames embedded in other sites are left alone. */
const TOP_ONLY = ['coupang.com', 'danawa.com', 'ssg.com']

const hostOf = (url: string) => URL.parse(url)?.hostname.toLowerCase() ?? ''
const under = (host: string, all: string[]) => all.some((d) => host === d || host.endsWith(`.${d}`))
const isGoogle = (url: string) => GOOGLE.includes(hostOf(url))

const ENGINE = '(KHTML, like Gecko)'
/** Removes the app name. The name may contain spaces, so remove only up to Chrome/. */
export const withoutApp = (ua: string) =>
  ua.includes(ENGINE) ? ua.replace(/(\)\s+)(?:[^)\s]+\s+)*?(Chrome\/)/, '$1$2') : ua
export const withoutElectron = (ua: string) => ua.replace(/\s+Electron\/\S+/, '')

/** The value for the whole session. ua is Electron's value without the app name. */
export const baseAgent = (ua: string, mode: BrowserIdentity) => (mode === 'clean' ? withoutElectron(ua) : ua)

/** Addresses whose request headers may be changed. Other requests are not held up. */
export const REWRITTEN = [...GOOGLE, ...TEAMS, ...FRAMED, ...TOP_ONLY].flatMap((d) => [
  `*://${d}/*`,
  ...(GOOGLE.includes(d) || TEAMS.includes(d) ? [] : [`*://*.${d}/*`]),
])

/** Adjusts request headers to the site. Returns what it received if nothing changes. */
export function headersFor(
  url: string,
  mainFrame: boolean,
  headers: Record<string, string>,
  ua: string,
): Record<string, string> {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === 'user-agent')
  if (!key) return headers
  const host = hostOf(url)
  const now = headers[key]!
  if (isGoogle(url)) {
    if (now === ua) return headers
    const kept = Object.entries(headers).filter(
      // Hints Electron sent by itself are right; hints that come with an emulated (mobile) value are wrong.
      ([k]) => now === withoutElectron(ua) || !k.toLowerCase().startsWith('sec-ch-ua'),
    )
    return { ...Object.fromEntries(kept), [key]: ua }
  }
  const strip = TEAMS.includes(host) || under(host, FRAMED) || (mainFrame && under(host, TOP_ONLY))
  return strip ? { ...headers, [key]: withoutElectron(now) } : headers
}

/** The value to give a page at this address separately. undefined if it equals the session's value. */
export function pageAgent(o: {
  url: string
  mobile: boolean
  mode: BrowserIdentity
  ua: string
}): UserAgent | undefined {
  const base = baseAgent(o.ua, o.mode)
  // Google login is told Electron even when emulating a mobile screen.
  if (isGoogle(o.url)) return base === o.ua ? undefined : { userAgent: o.ua, userAgentMetadata: desktop() }
  if (o.mobile) return mobile(o.ua)
  const host = hostOf(o.url)
  const clean = withoutElectron(o.ua)
  return base !== clean && (under(host, FRAMED) || under(host, TOP_ONLY))
    ? { userAgent: clean, userAgentMetadata: desktop() }
    : undefined
}

/** Changing only the name without values empties all the hints. Write this computer's values again. */
const desktop = (): Metadata => ({
  platform: process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'Linux',
  platformVersion:
    process.platform === 'darwin'
      ? (process.getSystemVersion?.() ?? '')
      : process.platform === 'win32'
        ? release()
        : '',
  architecture: process.arch === 'arm64' ? 'arm' : 'x86',
  model: '',
  mobile: false,
})

function mobile(ua: string): UserAgent {
  const major = /Chrome\/(\d+)/.exec(ua)?.[1] ?? '134'
  const brands = (v: (n: string) => string) => [
    { brand: 'Google Chrome', version: v(major) },
    { brand: 'Chromium', version: v(major) },
    { brand: 'Not/A)Brand', version: v('24') },
  ]
  return {
    userAgent: `Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/${major}.0.0.0 Mobile/15E148 Safari/604.1`,
    userAgentMetadata: {
      brands: brands((n) => n),
      fullVersionList: brands((n) => `${n}.0.0.0`),
      fullVersion: `${major}.0.0.0`,
      platform: 'iOS',
      platformVersion: '17.0',
      architecture: '',
      model: 'iPhone',
      mobile: true,
    },
  }
}
