/** Why an action failed. Adds navigation failure, script error and bad request to the codes in section 6.4 of the design. */
export type ActionErrorCode =
  | 'bad_request'
  | 'page_closed'
  | 'stale_ref'
  | 'not_found'
  | 'ambiguous'
  | 'not_actionable'
  | 'dialog_open'
  | 'timeout'
  | 'navigation_failed'
  | 'script_error'
  | 'run_ended'
  /** The agent does not have control. */
  | 'user_in_control'
  | 'waiting_approval'

/** The message says both what went wrong and what to do about it. */
export class ActionError extends Error {
  constructor(
    readonly code: ActionErrorCode,
    message: string,
  ) {
    super(message)
  }
}
