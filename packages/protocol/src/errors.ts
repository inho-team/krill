import * as z from 'zod'

/** Why the Pitter daemon could not do a terminal request. Screens translate this; the message keeps the original text. */
export const DaemonFailure = z.enum([
  /** The server has no connection to the daemon. */
  'unreachable',
  /** The daemon did not answer in time. */
  'no_reply',
  /** No daemon is linked to the device. */
  'not_linked',
  /** This daemon only serves the screen. */
  'terminals_off',
  'shell_unavailable',
  'start_failed',
  'terminal_gone',
  'terminal_ended',
  'bad_size',
  /** The program that holds the terminals disconnected from the daemon. */
  'host_lost',
  'host_timeout',
  /** The daemon does not know the request (older version). */
  'unsupported',
  'failed',
])
export type DaemonFailure = z.infer<typeof DaemonFailure>

/** Error codes to show on screen. With orcaMethod, the cause is an orca response (design 6.3). */
export type ApiErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'bad_request'
  | 'conflict'
  | 'host_not_found'
  | 'not_found'
  | 'host_disconnected'
  | 'orca_error'
  | 'orca_unexpected_response'
  /** It is unknown whether the request was handled. Call again only with the same request ID. */
  | 'outcome_unknown'
  /** After writing the body to the terminal, it cannot be confirmed that Enter was handled. */
  | 'terminal_submit_unknown'
  | 'pairing_failed'
  | 'browser_unavailable'
  | 'log_unavailable'
  | 'limit_reached'
  | 'page_closed'
  | 'space_closed'
  | 'blocked_url'
  | 'bad_url'
  /** Agent browser (design 6.4). */
  | 'busy'
  | 'stale_ref'
  | 'ambiguous'
  | 'not_actionable'
  | 'dialog_open'
  | 'timeout'
  | 'navigation_failed'
  | 'script_error'
  | 'run_ended'
  /** The user is in control, or it is waiting for the user's answer. */
  | 'user_in_control'
  | 'waiting_approval'
  | 'denied'
  /** The request seen on screen already ended or changed. */
  | 'request_gone'
  /** orca on that device does not accept this kind of answer (several choices, typed text). */
  | 'answer_unsupported'
  /** The chat to send the picked element to was closed */
  | 'session_gone'
  /** orca on that device does not accept chat images */
  | 'no_images'
  /** Another screen took over the space in the meantime and is controlling it. */
  | 'elsewhere'
  /** File operations on saved servers. The reason is in failure of FileError. */
  | 'file_failed'
  /** Remote admin lock. For locked, unlock it and call again. */
  | 'locked'
  | 'pin_not_set'
  | 'pin_wrong'
  | 'pin_locked'
  | 'passkey_failed'
  /** This request cuts off the connection in use. Confirm with the user and call again. */
  | 'would_disconnect'
  | 'internal'
  /** Connecting to the Pitter daemon (daemon_bad_code and so on). */
  | `daemon_${'bad_code' | 'not_tailnet' | 'refused' | 'unreachable' | 'update_failed' | 'update_reverted' | 'update_timeout' | 'update_older' | 'screen_failed'}`
  /** The pitter command cannot be installed on another device. */
  | `cli_${'tailscale_missing' | 'tailscale_error' | 'port_busy' | 'no_bundle'}`
  /** Apple or Google did not accept the notification. */
  | 'push_failed'
  /** This computer lacks the video engine or something it needs (ffmpeg and so on). */
  | 'video_unavailable'
  /** A mail service could not be read. The reason is in the failure of MailApiError. */
  | 'mail_failed'
  /** The part that reads and searches sources is missing from this app or has stopped. */
  | 'knowledge_unavailable'
  /** App control on the device cannot be turned on. */
  | `computer_${'bad_code' | 'wrong_host' | 'no_control' | 'pair_failed' | 'unreachable'}`

export type ApiError = {
  code: ApiErrorCode
  message: string
  orcaMethod?: string
  /** The field that was wrong in a failed validation (if any). */
  field?: string
  /** Set when the Pitter daemon could not do the request. */
  daemonFailure?: DaemonFailure
}

/** The daemon failure in an error reply, if any. A reason this version does not know counts as failed. */
export function daemonFailureIn(e: unknown): DaemonFailure | undefined {
  const failure = (e as { daemonFailure?: unknown } | null | undefined)?.daemonFailure
  return failure === undefined ? undefined : (DaemonFailure.safeParse(failure).data ?? 'failed')
}
