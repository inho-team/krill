import { timingSafeEqual } from 'node:crypto'
import {
  AnswerUnsupported,
  AutoPermissionUnavailable,
  OrcaRpcError,
  QuestionGone,
  QueuedChanged,
  QueuedGone,
  SendOutcomeUnknown,
  SpeechRefused,
  UnexpectedOrcaResponse,
} from '@pitter/orca-client'
import type { ApiError } from '@pitter/protocol'
import { DaemonRequestFailed } from '../hosts/daemon-connection.js'
import { HostNotFound } from './errors.js'

export function sameToken(given: string | undefined, expected: string): boolean {
  if (!given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function cookieValue(cookie: string | undefined, name: string): string | undefined {
  return cookie?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1]
}

/** 오류를 화면용 ApiError로 바꾼다. 페어링 코드 같은 입력값은 담지 않는다. */
export function toApiError(e: unknown): { status: 400 | 404 | 502 | 500; body: ApiError } {
  if (e instanceof HostNotFound) return { status: 404, body: { code: 'host_not_found', message: e.message } }
  if (e instanceof UnexpectedOrcaResponse)
    return { status: 502, body: { code: 'orca_unexpected_response', message: e.message, orcaMethod: e.method } }
  if (e instanceof OrcaRpcError)
    return { status: 502, body: { code: 'orca_error', message: e.message, orcaMethod: e.method } }
  if (e instanceof SendOutcomeUnknown)
    return {
      status: 502,
      body: {
        code: e.stage === 'terminal-submit' ? 'terminal_submit_unknown' : 'outcome_unknown',
        message: e.message,
        orcaMethod: e.method,
      },
    }
  if (e instanceof QueuedChanged) return { status: 400, body: { code: 'conflict', message: e.message } }
  if (e instanceof QuestionGone || e instanceof QueuedGone)
    return { status: 400, body: { code: 'request_gone', message: e.message } }
  if (e instanceof AnswerUnsupported) return { status: 400, body: { code: 'answer_unsupported', message: e.message } }
  if (e instanceof SpeechRefused || e instanceof AutoPermissionUnavailable)
    return { status: 400, body: { code: 'bad_request', message: e.message } }
  if (e instanceof DaemonRequestFailed)
    return { status: 500, body: { code: 'internal', message: e.message, daemonFailure: e.failure } }
  return { status: 500, body: { code: 'internal', message: e instanceof Error ? e.message : String(e) } }
}
