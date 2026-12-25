import { isLoopbackHost, readAddress, readTyped, type ApiErrorCode, type BrowserSearch } from '@pitter/protocol'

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

/** 주소 줄에 적은 글을 열 주소로 바꾼다. 주소가 아니면 검색 주소다. */
export function parseTyped(text: string, engine: BrowserSearch): string {
  return readTyped(text, engine)?.url ?? parseAddress(text)
}

/** 주소로 읽을 수 없으면 거절한다. */
export function parseAddress(text: string): string {
  const url = readAddress(text)
  if (!url) throw new BrowserError('bad_url', `열 수 없는 주소다: ${text.trim().slice(0, 200)}`)
  return url
}

const DEFAULT_PORTS: Record<string, number> = { 'http:': 80, 'ws:': 80, 'https:': 443, 'wss:': 443 }

/**
 * 페이지가 보내도 되는 요청인지. 파일과 Pitter 자신의 포트를 막는다.
 * 127.0.0.1을 가리키는 다른 이름으로 돌아가지 못하게 호스트 이름은 보지 않는다.
 * routed: localhost를 다른 기기에서 여는 페이지다. 그 포트는 이 컴퓨터의 것이 아니다.
 */
export function isAllowedRequest(raw: string, pitterPorts: number[], routed = false): boolean {
  const url = URL.parse(raw)
  if (!url || url.protocol === 'file:') return false
  if (routed && isLoopbackHost(url.hostname)) return true
  const known = DEFAULT_PORTS[url.protocol]
  return known === undefined || !pitterPorts.includes(url.port ? Number(url.port) : known)
}
