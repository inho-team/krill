// Verifies the owner before showing or copying a password. Ported from orca's browser-password-reauth.ts.
// Electron's fingerprint check does not unlock a key. It hides the screen; it is not encryption.
import type { PasswordCheck } from '@pitter/protocol'
import { systemPreferences } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

/** Like Chrome and Firefox, one check is good for 5 minutes. */
const KEEP_MS = 5 * 60_000
export type Owner = {
  check(): Promise<PasswordCheck>
  /** always: asks again even if just verified. */
  confirm(reason: string, always?: boolean): Promise<boolean>
}

export function touchId(): Owner {
  let last = 0
  let enrolled: Promise<boolean> | undefined
  // Keeps a Mac with the lid closed, or locked after several failures, from passing as a Mac without a fingerprint sensor.
  const hasFinger = () =>
    (enrolled ??= promisify(execFile)('/usr/bin/bioutil', ['-c'], { timeout: 5000 }).then(
      (r) => Number(/(\d+) biometric template/.exec(r.stdout)?.[1]) > 0,
      () => false,
    ))
  const check = async (): Promise<PasswordCheck> => {
    if (process.platform !== 'darwin') return 'none'
    if (systemPreferences.canPromptTouchID()) return 'touch-id'
    return (await hasFinger()) ? 'touch-id-unavailable' : 'none'
  }
  return {
    check,
    confirm: async (reason, always = false) => {
      if (!always && Date.now() - last < KEEP_MS) return true
      const by = await check()
      if (by !== 'touch-id') return by === 'none'
      try {
        await systemPreferences.promptTouchID(reason)
      } catch {
        return false
      }
      last = Date.now()
      return true
    },
  }
}
