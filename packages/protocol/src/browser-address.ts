import type { BrowserSearch } from './browser.js'

const SEARCH_URLS: Record<BrowserSearch, string> = {
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  bing: 'https://www.bing.com/search?q=',
  kagi: 'https://kagi.com/search?q=',
}
export const searchUrl = (text: string, engine: BrowserSearch) =>
  SEARCH_URLS[engine] + encodeURIComponent(text.trim().toWellFormed())

/** 다른 앱이나 파일, 코드를 여는 주소. 잘못 적은 것을 검색 사이트에 보내지 않는다. */
const NOT_SEARCH = /^(file|javascript|data|blob|about|chrome|devtools|view-source|vbscript):/i

/** `localhost:5173`은 프로토콜이 아니라 호스트와 포트다. */
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i

/** 주소 줄에 적은 글을 열 주소로 바꾼다. `http`, `https`, `about:blank`만 된다. 주소가 아니면 undefined. */
export function readAddress(text: string): string | undefined {
  const s = text.trim()
  if (s === 'about:blank') return s
  if (!s || /\s/.test(s)) return
  let url: URL | null
  if (SCHEME.test(s)) url = URL.parse(s)
  else {
    url = URL.parse(`https://${s}`)
    if (!url) return
    const ip = /^(\d+\.){3}\d+(?![^:/?#])/.test(s) || url.hostname.startsWith('[')
    // URL은 숫자 하나도 IP로 읽는다(3 → 0.0.0.3).
    if (!ip && /^[\d.]+$/.test(url.hostname)) return
    const local = url.hostname === 'localhost' || url.hostname.endsWith('.localhost')
    const name = !url.hostname.includes('.')
    // 낱말 하나는 주소인지 알 수 없다. 포트가 있으면 같은 망의 기기 이름으로 본다.
    if (name && !ip && !local && !/^[^/?#]*:\d+/.test(s)) return
    if (ip || local || name) url = URL.parse(`http://${s}`)
  }
  if (!url || !['http:', 'https:'].includes(url.protocol) || !url.hostname) return
  return url.href
}

/** 주소 줄에 적은 글이 갈 곳. 주소가 아니면 검색이다. 어느 쪽도 아니면 undefined. */
export function readTyped(text: string, engine: BrowserSearch): { url: string; search: boolean } | undefined {
  const url = readAddress(text)
  if (url) return { url, search: false }
  const s = text.trim()
  // `ftp://…`처럼 다른 프로토콜의 주소는 말이 아니다.
  if (!s || NOT_SEARCH.test(s) || /^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return
  return { url: searchUrl(s, engine), search: true }
}

/**
 * 방문한 주소로 적던 글의 나머지를 채운다. 규칙은 orca(MIT)의 주소 줄을 따른다(출처: packages/orca-client/NOTICE.md).
 * 호스트를 적는 동안에는 호스트까지만 채운다. 깊은 페이지로 갑자기 가지 않게 하기 위해서다.
 */
export function completeAddress(typed: string, visited: string): { text: string; url: string } | undefined {
  const to = URL.parse(visited)
  if (!typed || /\s/.test(typed) || !to || !/^https?:$/.test(to.protocol)) return
  const scheme = /^[a-z][a-z\d+.-]*:\/\//i.exec(typed)?.[0].length ?? 0
  const slash = typed.indexOf('/', scheme)
  const inHost = slash === -1
  const bare = (s: string) => s.replace(/^www\./, '')
  const path = to.href.slice(to.protocol.length + 2)
  const forms = inHost ? [bare(to.host), to.host, to.origin] : [bare(path), path, to.href]
  // 호스트는 대소문자를 가리지 않지만 경로는 가린다.
  const end = inHost ? typed.length : slash
  const form = forms.find(
    (f) => f.slice(0, end).toLowerCase() === typed.slice(0, end).toLowerCase() && f.startsWith(typed.slice(end), end),
  )
  if (!form || form.length <= typed.length) return
  const text = typed + form.slice(typed.length)
  const url = readAddress(text)
  // 보이는 글을 그대로 열었을 때 방문한 그곳으로 가야 한다(http와 https, 낱말 하나인 호스트).
  if (!url || !sameSite(url, to) || (!inHost && rest(url) !== rest(to.href))) return
  return { text, url }
}
const rest = (raw: string) => {
  const u = URL.parse(raw)!
  return u.pathname + u.search + u.hash
}
/** www.만 다른 같은 사이트. */
const sameSite = (raw: string, to: URL) => {
  const u = URL.parse(raw)!
  return u.protocol === to.protocol && u.host.replace(/^www\./, '') === to.host.replace(/^www\./, '')
}
