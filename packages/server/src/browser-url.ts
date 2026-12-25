import type { ApiErrorCode } from '@pitter/protocol'

/** 화면과 명령이 코드로 구분하는 브라우저 오류. */
export class BrowserError extends Error {
  constructor(
    readonly code: Extract<
      ApiErrorCode,
      | 'browser_unavailable'
      | 'limit_reached'
      | 'page_closed'
      | 'space_closed'
      | 'blocked_url'
      | 'bad_url'
      | 'busy'
      | 'run_ended'
      | 'denied'
      | 'request_gone'
      | 'session_gone'
      | 'no_images'
      | 'elsewhere'
      | 'bad_request'
    >,
    message: string,
  ) {
    super(message)
  }
}

/** `localhost:5173`은 프로토콜이 아니라 호스트와 포트다. */
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i

/** 주소 줄에 적은 글을 열 주소로 바꾼다. `http`, `https`, `about:blank`만 된다. */
export function parseAddress(text: string): string {
  const s = text.trim()
  const bad = () => new BrowserError('bad_url', `열 수 없는 주소다: ${s.slice(0, 200)}`)
  if (s === 'about:blank') return s
  if (!s || /\s/.test(s)) throw bad()
  let url: URL | null
  if (SCHEME.test(s)) url = URL.parse(s)
  else {
    url = URL.parse(`https://${s}`)
    if (!url) throw bad()
    const ip = /^(\d+\.){3}\d+(?![^:/?#])/.test(s) || url.hostname.startsWith('[')
    // URL은 숫자 하나도 IP로 읽는다(3 → 0.0.0.3).
    if (!ip && /^[\d.]+$/.test(url.hostname)) throw bad()
    const local = url.hostname === 'localhost' || url.hostname.endsWith('.localhost')
    const name = !url.hostname.includes('.')
    // 낱말 하나는 주소인지 알 수 없다. 포트가 있으면 같은 망의 기기 이름으로 본다.
    if (name && !ip && !local && !/^[^/?#]*:\d+/.test(s)) throw bad()
    if (ip || local || name) url = URL.parse(`http://${s}`)
  }
  if (!url || !['http:', 'https:'].includes(url.protocol) || !url.hostname) throw bad()
  return url.href
}

const DEFAULT_PORTS: Record<string, number> = { 'http:': 80, 'ws:': 80, 'https:': 443, 'wss:': 443 }

/**
 * 페이지가 보내도 되는 요청인지. 파일과 Pitter 자신의 포트를 막는다.
 * 127.0.0.1을 가리키는 다른 이름으로 돌아가지 못하게 호스트 이름은 보지 않는다.
 */
export function isAllowedRequest(raw: string, pitterPorts: number[]): boolean {
  const url = URL.parse(raw)
  if (!url || url.protocol === 'file:') return false
  const known = DEFAULT_PORTS[url.protocol]
  return known === undefined || !pitterPorts.includes(url.port ? Number(url.port) : known)
}
