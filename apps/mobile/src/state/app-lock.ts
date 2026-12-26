/** Locks again when coming back after being in another app longer than this. */
export const AWAY_MS = 60_000

/**
 * The app lock. When on, it locks on opening the app and on returning after a long absence, and opens with the phone's face, fingerprint or passcode.
 * It stops whoever holds the phone, and does not replace the server's admin lock (PIN).
 */
export class AppLock {
  private on: boolean
  private shut: boolean
  private leftAt: number | undefined
  private readonly heard = new Set<() => void>()

  constructor(
    enabled: boolean,
    private readonly now: () => number = Date.now,
  ) {
    this.on = enabled
    this.shut = enabled
  }

  readonly subscribe = (hear: () => void) => {
    this.heard.add(hear)
    return () => void this.heard.delete(hear)
  }
  readonly enabled = () => this.on
  readonly locked = () => this.shut

  /** Call only after the person has been verified. It is open right after turning it on or off. */
  enable(on: boolean): void {
    this.on = on
    this.set(false)
  }
  /** The person was verified. */
  open(): void {
    this.set(false)
  }
  /** The app went to the background. */
  left(): void {
    this.leftAt ??= this.now()
  }
  /** The app came to the front again. */
  back(): void {
    const away = this.leftAt === undefined ? 0 : this.now() - this.leftAt
    this.leftAt = undefined
    if (this.on && away >= AWAY_MS) this.set(true)
  }

  private set(shut: boolean): void {
    if (this.shut === shut) return
    this.shut = shut
    for (const hear of this.heard) hear()
  }
}
