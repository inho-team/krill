import { daemonFailureIn, type ApiError } from '@pitter/protocol'
import type { Translate } from '../i18n/index.js'

/** The text for a refused request. A daemon failure is shown in the screen's language, anything else as received. */
export function refusedText(e: ApiError, t: Translate): string {
  const failure = daemonFailureIn(e)
  return failure ? t(`daemon.fail.${failure}`) : e.message
}
