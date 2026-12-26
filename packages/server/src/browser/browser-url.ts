import { isLoopbackHost, readAddress, readTyped, type ApiErrorCode, type BrowserSearch } from '@pitter/protocol'

/** Browser errors that screens and commands tell apart by code. */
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

/** Turns text typed in the address bar into an address to open. If it is not an address, a search address. */
export function parseTyped(text: string, engine: BrowserSearch): string {
  return readTyped(text, engine)?.url ?? parseAddress(text)
}

/** Refuses if it cannot be read as an address. */
export function parseAddress(text: string): string {
  const url = readAddress(text)
  if (!url) throw new BrowserError('bad_url', `This address cannot be opened: ${text.trim().slice(0, 200)}`)
  return url
}

const DEFAULT_PORTS: Record<string, number> = { 'http:': 80, 'ws:': 80, 'https:': 443, 'wss:': 443 }

/**
 * Whether a page may send this request. Blocks files and Pitter's own ports.
 * The host name is not considered, so another name pointing to 127.0.0.1 cannot get around it.
 * routed: a page that opens localhost on another device. That port does not belong to this computer.
 */
export function isAllowedRequest(raw: string, pitterPorts: number[], routed = false): boolean {
  const url = URL.parse(raw)
  if (!url || url.protocol === 'file:') return false
  if (routed && isLoopbackHost(url.hostname)) return true
  const known = DEFAULT_PORTS[url.protocol]
  return known === undefined || !pitterPorts.includes(url.port ? Number(url.port) : known)
}
