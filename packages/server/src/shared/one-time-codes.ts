import { randomInt } from 'node:crypto'

/** 혼동 글자(0·1·O·I)를 뺀 코드 글자. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const TTL_MS = 5 * 60_000
const MAX_WRONG = 5

/** 코드가 틀리거나 지났다. */
export class ClaimRefused extends Error {}

/** 5분 동안 한 번만 쓰는 등록 코드. 값은 코드가 무엇을 등록하는지다. */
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

  /** 맞으면 코드를 버리고 값을 준다. */
  take(code: string): T | undefined {
    const found = this.codes.get(code)
    this.codes.delete(code)
    if (found && found.expiresAt >= Date.now()) return found.value
    // 틀린 코드가 5번이면 살아 있는 코드를 모두 버린다(맞혀 보기 막기).
    if (++this.wrong >= MAX_WRONG) this.codes.clear()
    return undefined
  }

  drop(when: (value: T) => boolean): void {
    for (const [code, { value }] of this.codes) if (when(value)) this.codes.delete(code)
  }

  /** 아직 쓸 수 있는 코드가 있다. */
  get live(): boolean {
    return [...this.codes.values()].some((c) => c.expiresAt >= Date.now())
  }
}
