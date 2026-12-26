import { OrcaRpcError, SendOutcomeUnknown, UnexpectedOrcaResponse } from '@pitter/orca-client'
import type { DaemonFailure } from '@pitter/protocol'

export class HostNotFound extends Error {
  constructor(id: string) {
    super(`No such device: ${id}`)
  }
}

/** Cannot be read or sent. 504 means it is unknown whether it was processed. The command shows the text as is. */
export class LookupError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 502 | 504,
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause })
  }
}

/** Codes orca answers with when it may already have been processed. */
const MAYBE_DONE = new Set([
  'agent_session_operation_unknown',
  'agent_session_ownership_unknown',
  'agent_session_journal_unreadable',
  'agent_session_owner_restart_failed',
])

/** Errors from calls that change something. If it may have been processed, turn it into SendOutcomeUnknown (unknown response shapes too). */
export function settled(method: string, e: unknown): unknown {
  const maybe = e instanceof UnexpectedOrcaResponse || (e instanceof OrcaRpcError && MAYBE_DONE.has(e.code))
  return maybe ? new SendOutcomeUnknown(method, e) : e
}

/** The reason shown to the command. Raw text that may contain addresses is not given out. */
export function reason(e: unknown): string {
  if (e instanceof OrcaRpcError && e.code === 'method_not_found')
    return 'orca does not know this command. Update orca on that device.'
  if (e instanceof OrcaRpcError || e instanceof UnexpectedOrcaResponse) return e.message
  return 'Could not connect.'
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
