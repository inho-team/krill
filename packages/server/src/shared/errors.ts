import { OrcaRpcError, SendOutcomeUnknown, UnexpectedOrcaResponse } from '@pitter/orca-client'
import type { DaemonFailure } from '@pitter/protocol'

export class HostNotFound extends Error {
  constructor(id: string) {
    super(`기기가 없다: ${id}`)
  }
}

/** 조회하거나 보낼 수 없다. 504는 처리됐는지 모르는 경우다. 문구를 명령이 그대로 보여 준다. */
export class LookupError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 502 | 504,
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause })
  }
}

/** 이미 처리됐을 수 있다고 orca가 답한 코드. */
const MAYBE_DONE = new Set([
  'agent_session_operation_unknown',
  'agent_session_ownership_unknown',
  'agent_session_journal_unreadable',
  'agent_session_owner_restart_failed',
])

/** 무엇을 바꾸는 호출의 오류. 처리됐을 수 있으면 SendOutcomeUnknown으로 바꾼다(모르는 응답 모양도 그렇다). */
export function settled(method: string, e: unknown): unknown {
  const maybe = e instanceof UnexpectedOrcaResponse || (e instanceof OrcaRpcError && MAYBE_DONE.has(e.code))
  return maybe ? new SendOutcomeUnknown(method, e) : e
}

/** 명령에 보일 이유. 주소가 섞일 수 있는 원문은 내지 않는다. */
export function reason(e: unknown): string {
  if (e instanceof OrcaRpcError && e.code === 'method_not_found')
    return 'orca가 이 명령을 모른다. 그 기기의 orca를 업데이트한다.'
  if (e instanceof OrcaRpcError || e instanceof UnexpectedOrcaResponse) return e.message
  return '연결하지 못했다.'
}

/** A daemon request that failed. toApiError passes the reason on to the screens. */
export class DaemonRequestFailed extends Error {
  constructor(
    readonly failure: DaemonFailure,
    message: string,
  ) {
    super(message)
  }
}
