import { randomInt } from 'node:crypto'

/** Code characters without the confusing ones (0, 1, O, I). */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const TTL_MS = 5 * 60_000
const MAX_WRONG = 5

/** The code is wrong or has expired. */
export class ClaimRefused extends Error {}

/** Registration codes usable once within 5 minutes. The value says what the code registers. */
export class OneTimeCodes<T> {
  private readonly codes = new Map<string, { value: T; expiresAt: number }>()
  private wrong = 0

  create(value: T): { code: string; expiresAt: number } {
    let code = ''
    for (let i = 0; i < 8; i++) code += ALPHABET[randomInt(ALPHABET.length)]
    const expiresAt = Date.now() + TTL_MS
    this.codes.set(code, { value, expiresAt })
    this.wrong = 0
    return { code, expiresAt }
  }

  /** If it matches, discards the code and returns the value. */
  take(code: string): T | undefined {
    const found = this.codes.get(code)
    this.codes.delete(code)
    if (found && found.expiresAt >= Date.now()) return found.value
    // After 5 wrong codes, discard every live code (to prevent guessing).
    if (++this.wrong >= MAX_WRONG) this.codes.clear()
    return undefined
  }

  drop(when: (value: T) => boolean): void {
    for (const [code, { value }] of this.codes) if (when(value)) this.codes.delete(code)
  }

  /** Some code can still be used. */
  get live(): boolean {
    return [...this.codes.values()].some((c) => c.expiresAt >= Date.now())
  }
}
