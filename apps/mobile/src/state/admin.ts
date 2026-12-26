import type { Unlocked, UnlockStatus } from '@pitter/protocol'

/** The PIN the server accepts is 6–12 digits. */
export const isPin = (s: string) => /^\d{6,12}$/.test(s)

/** What to show in front of the lock. noPin and pinLocked can be resolved only on the computer. */
export type LockView = 'noPin' | 'pinLocked' | 'ask'
export const lockView = (s: UnlockStatus): LockView => (!s.pinSet ? 'noPin' : s.pinLocked ? 'pinLocked' : 'ask')

/** An unlock about to expire may end before the request arrives, so it is not used. */
const MARGIN_MS = 5000

/** The open admin lock. It is not kept on the phone, so it is gone when the app quits. */
export class Unlock {
  private held: Unlocked | undefined
  constructor(private readonly now: () => number = Date.now) {}
  put(u: Unlocked): void {
    this.held = u
  }
  clear(): void {
    this.held = undefined
  }
  /** An unlock that is still usable. Dropped if its time has passed. */
  token(): string | undefined {
    if (this.held && this.held.expiresAt - MARGIN_MS <= this.now()) this.held = undefined
    return this.held?.token
  }
}
export const unlock = new Unlock()
