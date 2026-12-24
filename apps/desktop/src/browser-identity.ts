// 사이트에 알리는 브라우저 정보(User-Agent). 규칙과 사이트 목록은 orca를 따른다(출처: packages/orca-client/NOTICE.md).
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

/** Google은 다른 브라우저인 척하는 로그인을 거절한다. Electron이라고 그대로 알린다. */
const GOOGLE = ['accounts.google.com', 'accounts.youtube.com']
/** Electron이라고 적힌 요청에 빈 화면을 준다. 페이지의 코드는 가리지 않으므로 요청에서만 뺀다. */
const TEAMS = ['teams.microsoft.com', 'teams.live.com', 'teams.cloud.microsoft']
/** 다른 사이트에 든 창에서도 Electron을 막는다. */
const FRAMED = ['chase.com']
/** 페이지로 열 때만 막는다. 다른 사이트에 든 광고 창은 건드리지 않는다. */
const TOP_ONLY = ['coupang.com', 'danawa.com', 'ssg.com']

const hostOf = (url: string) => URL.parse(url)?.hostname.toLowerCase() ?? ''
const under = (host: string, all: string[]) => all.some((d) => host === d || host.endsWith(`.${d}`))
const isGoogle = (url: string) => GOOGLE.includes(hostOf(url))

const ENGINE = '(KHTML, like Gecko)'
/** 앱 이름을 뺀다. 이름에는 빈칸이 들 수 있어 Chrome/ 앞까지만 지운다. */
export const withoutApp = (ua: string) =>
  ua.includes(ENGINE) ? ua.replace(/(\)\s+)(?:[^)\s]+\s+)*?(Chrome\/)/, '$1$2') : ua
export const withoutElectron = (ua: string) => ua.replace(/\s+Electron\/\S+/, '')

/** 세션 전체의 값. ua는 앱 이름을 뺀 Electron의 값이다. */
export const baseAgent = (ua: string, mode: BrowserIdentity) => (mode === 'clean' ? withoutElectron(ua) : ua)

/** 요청의 머리말을 바꿀 수 있는 주소. 나머지 요청은 기다리게 하지 않는다. */
export const REWRITTEN = [...GOOGLE, ...TEAMS, ...FRAMED, ...TOP_ONLY].flatMap((d) => [
  `*://${d}/*`,
  ...(GOOGLE.includes(d) || TEAMS.includes(d) ? [] : [`*://*.${d}/*`]),
])

/** 요청의 머리말을 사이트에 맞춘다. 바꿀 것이 없으면 받은 것을 그대로 준다. */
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
      // Electron이 스스로 보낸 힌트는 맞고, 흉내 낸 것(모바일)에 딸린 힌트는 틀리다.
      ([k]) => now === withoutElectron(ua) || !k.toLowerCase().startsWith('sec-ch-ua'),
    )
    return { ...Object.fromEntries(kept), [key]: ua }
  }
  const strip = TEAMS.includes(host) || under(host, FRAMED) || (mainFrame && under(host, TOP_ONLY))
  return strip ? { ...headers, [key]: withoutElectron(now) } : headers
}

/** 이 주소의 페이지에 따로 줄 값. 세션의 값과 같으면 undefined다. */
export function pageAgent(o: {
  url: string
  mobile: boolean
  mode: BrowserIdentity
  ua: string
}): UserAgent | undefined {
  const base = baseAgent(o.ua, o.mode)
  // Google 로그인은 모바일 화면을 흉내 낼 때도 Electron이라고 알린다.
  if (isGoogle(o.url)) return base === o.ua ? undefined : { userAgent: o.ua, userAgentMetadata: desktop() }
  if (o.mobile) return mobile(o.ua)
  const host = hostOf(o.url)
  const clean = withoutElectron(o.ua)
  return base !== clean && (under(host, FRAMED) || under(host, TOP_ONLY))
    ? { userAgent: clean, userAgentMetadata: desktop() }
    : undefined
}

/** 값 없이 이름만 바꾸면 힌트가 모두 빈다. 이 컴퓨터의 값을 다시 적는다. */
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
