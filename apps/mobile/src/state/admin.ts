import type { Unlocked, UnlockStatus } from '@pitter/protocol'

/** 서버가 받는 PIN은 숫자 6~12자리다. */
export const isPin = (s: string) => /^\d{6,12}$/.test(s)

/** 잠금 앞에서 보일 것. noPin과 pinLocked는 컴퓨터에서만 풀 수 있다. */
export type LockView = 'noPin' | 'pinLocked' | 'ask'
export const lockView = (s: UnlockStatus): LockView => (!s.pinSet ? 'noPin' : s.pinLocked ? 'pinLocked' : 'ask')

/** 곧 끝날 잠금 풀림은 요청이 닿기 전에 끝날 수 있어 쓰지 않는다. */
const MARGIN_MS = 5000

/** 푼 관리 잠금. 폰에 남기지 않아 앱을 끄면 사라진다. */
export class Unlock {
  private held: Unlocked | undefined
  constructor(private readonly now: () => number = Date.now) {}
  put(u: Unlocked): void {
    this.held = u
  }
  clear(): void {
    this.held = undefined
  }
  /** 아직 쓸 수 있는 잠금 풀림. 시간이 지났으면 버린다. */
  token(): string | undefined {
    if (this.held && this.held.expiresAt - MARGIN_MS <= this.now()) this.held = undefined
    return this.held?.token
  }
}
export const unlock = new Unlock()
