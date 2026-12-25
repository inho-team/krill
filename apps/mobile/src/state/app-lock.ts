/** 이만큼 넘게 다른 앱에 있다 돌아오면 다시 잠근다. */
export const AWAY_MS = 60_000

/**
 * 앱 잠금. 켜 두면 앱을 열 때와 오래 떠났다 돌아올 때 잠기고, 폰의 얼굴·지문·암호로 푼다.
 * 폰을 든 사람을 막는 것이고, 서버의 관리 잠금(PIN)을 대신하지 않는다.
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

  /** 본인 확인을 마친 뒤에만 부른다. 켜고 끈 직후에는 열려 있다. */
  enable(on: boolean): void {
    this.on = on
    this.set(false)
  }
  /** 본인 확인을 통과했다. */
  open(): void {
    this.set(false)
  }
  /** 앱이 뒤로 갔다. */
  left(): void {
    this.leftAt ??= this.now()
  }
  /** 앱이 다시 앞에 왔다. */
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
