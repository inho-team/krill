import type { MailFailure } from '@pitter/protocol'

/** A failed mail operation. The message names only the command and the kind, never an address or mail text. */
export class MailError extends Error {
  constructor(
    readonly failure: MailFailure,
    readonly command: string,
  ) {
    super(`Mail ${command} failed: ${failure}`)
    this.name = 'MailError'
  }
}

type Raw = { code?: unknown; authenticationFailed?: unknown; serverResponseCode?: unknown }

const DNS = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NODATA'])
const LOST = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTDOWN',
  'NoConnection',
  'EConnectionClosed',
  'ClosedAfterConnectTLS',
  'ClosedAfterConnectText',
  'ETHROTTLE',
])
/** Refusals that are about the service, not about the password. Retrying later is right. */
const BUSY = new Set(['UNAVAILABLE', 'INUSE', 'LIMIT', 'SERVERBUG', 'OVERQUOTA'])

export function toMailError(e: unknown, command: string): MailError {
  if (e instanceof MailError) return e
  const raw = (typeof e === 'object' && e !== null ? e : {}) as Raw
  const code = typeof raw.code === 'string' ? raw.code : ''
  if (typeof raw.serverResponseCode === 'string' && BUSY.has(raw.serverResponseCode.toUpperCase()))
    return new MailError('lost', command)
  if (raw.authenticationFailed === true) return new MailError('auth', command)
  if (DNS.has(code)) return new MailError('dns', command)
  if (/TIMEOUT|TIMEDOUT/i.test(code)) return new MailError('timeout', command)
  if (/CERT|SELF_SIGNED|UNABLE_TO_|^ERR_(TLS|SSL)|^EPROTO$/.test(code)) return new MailError('tls', command)
  if (LOST.has(code)) return new MailError('lost', command)
  return new MailError('protocol', command)
}
