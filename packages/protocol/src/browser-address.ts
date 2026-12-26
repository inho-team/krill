import type { BrowserSearch } from './browser.js'

const SEARCH_URLS: Record<BrowserSearch, string> = {
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  bing: 'https://www.bing.com/search?q=',
  kagi: 'https://kagi.com/search?q=',
}
export const searchUrl = (text: string, engine: BrowserSearch) =>
  SEARCH_URLS[engine] + encodeURIComponent(text.trim().toWellFormed())

/** Addresses that open another app, a file or code. Typing mistakes are not sent to a search site. */
const NOT_SEARCH = /^(file|javascript|data|blob|about|chrome|devtools|view-source|vbscript):/i

/** In `localhost:5173`, that is a host and a port, not a protocol. */
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i

/** Turns the text typed in the address bar into an address to open. Only `http`, `https` and `about:blank` are allowed. undefined if it is not an address. */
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
    // URL reads even a single number as an IP (3 → 0.0.0.3).
    if (!ip && /^[\d.]+$/.test(url.hostname)) return
    const local = url.hostname === 'localhost' || url.hostname.endsWith('.localhost')
    const name = !url.hostname.includes('.')
    // A single word may or may not be an address. With a port, it is taken as the name of a device on the same network.
    if (name && !ip && !local && !/^[^/?#]*:\d+/.test(s)) return
    if (ip || local || name) url = URL.parse(`http://${s}`)
  }
  if (!url || !['http:', 'https:'].includes(url.protocol) || !url.hostname) return
  return url.href
}

/** Where the text typed in the address bar goes. If it is not an address, it is a search. undefined if it is neither. */
export function readTyped(text: string, engine: BrowserSearch): { url: string; search: boolean } | undefined {
  const url = readAddress(text)
  if (url) return { url, search: false }
  const s = text.trim()
  // An address with another protocol, like `ftp://…`, is not words.
  if (!s || NOT_SEARCH.test(s) || /^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return
  return { url: searchUrl(s, engine), search: true }
}

/**
 * Completes the rest of the text being typed with visited addresses. The rules follow the address bar in orca (MIT) (source: packages/orca-client/NOTICE.md).
 * While the host is being typed, only the host is completed. This avoids suddenly going to a deep page.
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
  // The host is case-insensitive, but the path is case-sensitive.
  const end = inHost ? typed.length : slash
  const form = forms.find(
    (f) => f.slice(0, end).toLowerCase() === typed.slice(0, end).toLowerCase() && f.startsWith(typed.slice(end), end),
  )
  if (!form || form.length <= typed.length) return
  const text = typed + form.slice(typed.length)
  const url = readAddress(text)
  // Opening the visible text as is must lead to the visited place (http and https, hosts of a single word).
  if (!url || !sameSite(url, to) || (!inHost && rest(url) !== rest(to.href))) return
  return { text, url }
}
const rest = (raw: string) => {
  const u = URL.parse(raw)!
  return u.pathname + u.search + u.hash
}
/** The same site, differing only in www. */
const sameSite = (raw: string, to: URL) => {
  const u = URL.parse(raw)!
  return u.protocol === to.protocol && u.host.replace(/^www\./, '') === to.host.replace(/^www\./, '')
}
