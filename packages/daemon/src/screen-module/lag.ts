/** 비울 때 남겨도 되는 장수. 더 남긴 채 이으면 한 장씩 켜고 끄게 되고, 앱이 남는 전송량을 한 장에 몰아 써서 더 밀린다. */
const DRAINED = 1
const EASE = 0.3
/** 붙드는 장수를 다시 알아보는 간격. 알아볼 때마다 화면이 잠깐(0.2초쯤) 쉰다. */
const KEPT_MS = 10_000

type Frame = { at: number; bytes: number }

/** 한 화면이 확인(ack)을 얼마나 늦게 보내는지 잰다. 시각은 모두 밀리초다. */
export class Lag {
  private readonly unacked: Frame[] = []
  private last: { ackedAt: number; sentAt: number } | undefined
  /** 느린 망에서 1바이트를 보내는 시간. 망이 밀리지 않으면 거의 0이다. */
  private msPerByte = 0
  /** 왕복에 걸리는 시간. 지금 구간과 앞 구간의 최솟값이라, 보는 중에 망이 바뀌어도 따라간다. */
  private trip: { since: number; ms: number; before: number } | undefined
  /** 디코더가 붙들고 있는 것으로 보이는 장수. */
  private kept = 0
  private keptAt = 0

  constructor(private readonly windowMs: number) {}

  get pending(): number {
    return this.unacked.length
  }

  sent(bytes: number, now: number): void {
    this.unacked.push({ at: now, bytes })
  }

  acked(count: number, now: number): void {
    const frames = this.unacked.splice(0, count)
    const newest = frames.at(-1)
    if (!newest) return
    this.kept = now - this.keptAt > KEPT_MS ? 0 : Math.min(this.kept, this.pending)
    if (this.last) {
      const gap = now - this.last.ackedAt
      const each = gap / frames.reduce((sum, f) => sum + f.bytes, 0)
      // 보낸 간격보다 확인 간격이 훨씬 길면 망이 느린 것이다. 아니면 띄엄띄엄 보낸 것이라 값을 올리지 않는다.
      const slow = newest.at - this.last.sentAt < gap / 2
      this.msPerByte += (slow ? each - this.msPerByte : Math.min(0, each - this.msPerByte)) * EASE
    }
    this.last = { ackedAt: now, sentAt: newest.at }
    // 비운 직후의 확인에도 앞 장과 자기 장을 보내는 시간이 들어 있어 뺀다.
    const ms = Math.max(0, now - newest.at - 2 * newest.bytes * this.msPerByte)
    if (!this.trip) this.trip = { since: now, ms, before: Infinity }
    else if (now - this.trip.since > this.windowMs) this.trip = { since: now, ms, before: this.trip.ms }
    else this.trip.ms = Math.min(this.trip.ms, ms)
  }

  /** 확인받지 못한 가장 오래된 프레임이 왕복보다 overMs 넘게 늦다. */
  late(overMs: number, now: number): boolean {
    const oldest = this.unacked[0]
    const trip = this.trip ? Math.min(this.trip.ms, this.trip.before) : 0
    return oldest !== undefined && now - oldest.at > trip + overMs
  }

  get drained(): boolean {
    return this.pending <= this.kept + DRAINED
  }

  /** 가장 오래된 프레임의 확인이 올 만한 시간의 두 배. */
  get patienceMs(): number {
    return 2 * (this.unacked[0]?.bytes ?? 0) * this.msPerByte
  }

  /** 기다려도 확인이 오지 않았다. 남은 것은 디코더가 붙들고 있는 것으로 본다. */
  stuck(now: number): void {
    this.kept = this.pending
    this.keptAt = now
  }
}
