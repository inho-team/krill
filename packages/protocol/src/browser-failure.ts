import * as z from 'zod'
import type { ApiError } from './errors.js'

/** Why an action on a page failed. Screens translate this; the message keeps the original text. */
export const BrowserFailure = z.enum([
  'bad_request',
  'page_closed',
  'stale_ref',
  'not_found',
  'ambiguous',
  'not_actionable',
  'dialog_open',
  'timeout',
  'navigation_failed',
  'script_error',
  'run_ended',
  'user_in_control',
  'waiting_approval',
])
export type BrowserFailure = z.infer<typeof BrowserFailure>
export type BrowserActionError = ApiError & { browserFailure: BrowserFailure }

/** The page action failure in an error reply. undefined for other errors and for reasons this version does not know. */
export const browserFailureIn = (e: unknown): BrowserFailure | undefined =>
  BrowserFailure.safeParse((e as { browserFailure?: unknown } | null | undefined)?.browserFailure).data
