import type { DaemonFailure } from '@pitter/protocol'

/** A failure the Pitter server is told the reason for, so screens can show it in their own language. */
export class DaemonError extends Error {
  constructor(
    readonly failure: DaemonFailure,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}
