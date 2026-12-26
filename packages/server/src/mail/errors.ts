import type { MailFailure } from '@pitter/protocol'

/** The request itself is wrong. */
export class MailRefused extends Error {
  constructor(
    readonly code: 'not_found' | 'conflict',
    message: string,
  ) {
    super(message)
    this.name = 'MailRefused'
  }
}

/** The mail service or the saved password failed. Carries only the reason. */
export class MailFailed extends Error {
  constructor(readonly failure: MailFailure) {
    super(`Mail failed: ${failure}`)
    this.name = 'MailFailed'
  }
}

/** The mail package is loaded on demand, so its error class cannot be tested with instanceof here. */
export function failureOf(e: unknown): MailFailure | undefined {
  if (e instanceof MailFailed) return e.failure
  return e instanceof Error && e.name === 'MailError' ? (e as Error & { failure: MailFailure }).failure : undefined
}
