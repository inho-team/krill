/** 비울 때 남겨도 되는 장수. 더 남긴 채 이으면 한 장씩 켜고 끄게 되고, 앱이 남는 전송량을 한 장에 몰아 써서 더 밀린다. */
const DRAINED = 1
/** 붙드는 장수를 다시 알아보는 간격. 알아볼 때마다 화면이 잠깐(0.2초쯤) 쉰다. */
const KEPT_MS = 10_000
/** 쉬는 동안 확인이 이만큼은 와야 속도를 잰다. */
const RATE_FRAMES = 3

/** 보낸 간격이 이보다 길면 그 사이에 쉰 것으로 본다. */
const PAUSE_MS = 50
/** 확인 간격이 흔들리는 폭. */
const JITTER_MS = 20

type Frame = { at: number; bytes: number }
type Trip = { ms: number; bytes: number }

/** 한 화면이 확인(ack)을 얼마나 늦게 보내는지 잰다. 시각은 모두 밀리초다. */
export class Lag {
  private readonly unacked: Frame[] = []
  /** 보내고 확인받기까지 가장 빨랐던 것. 지금 구간과 앞 구간만 보므로, 보는 중에 망이 바뀌어도 따라간다. */
  private trip: { since: number; now: Trip; before: Trip | undefined } | undefined
  /** 이번에 쉬는 동안 받은 확인. 새 프레임이 나가지 않아 망의 속도가 드러난다. */
  private drain:
    | { ackedAt: number; sentAt: number; lastAt: number; frames: number; ms: number; sentMs: number; bytes: number }
    | undefined
  /** 느린 망에서 1바이트를 보내는 시간. 느리지 않으면 0이다. */
  private msPerByte = 0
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

  acked(count: number, now: number, held: boolean): void {
    const frames = this.unacked.splice(0, count)
    const newest = frames.at(-1)
    if (!newest) return
    this.kept = now - this.keptAt > KEPT_MS ? 0 : Math.min(this.kept, this.pending)
    this.measureRate(frames, newest, now, held)
    const trip = { ms: now - newest.at, bytes: newest.bytes }
    if (!this.trip) this.trip = { since: now, now: trip, before: undefined }
    else if (now - this.trip.since > this.windowMs) this.trip = { since: now, now: trip, before: this.trip.now }
    else if (trip.ms < this.trip.now.ms) this.trip.now = trip
  }

  private measureRate(frames: Frame[], newest: Frame, now: number, held: boolean): void {
    if (!held) {
      this.drain = undefined
      return
    }
    // 앞서 쉬기 전에 보낸 프레임과 그 뒤의 것을 함께 세면, 쉰 시간이 보낸 간격에 섞인다.
    if (!this.drain || newest.at - this.drain.lastAt > PAUSE_MS) {
      this.drain = { ackedAt: now, sentAt: newest.at, lastAt: newest.at, frames: 0, ms: 0, sentMs: 0, bytes: 0 }
      return
    }
    const d = this.drain
    d.ms = now - d.ackedAt
    d.sentMs = newest.at - d.sentAt
    d.lastAt = newest.at
    d.frames += frames.length
    for (const f of frames) d.bytes += f.bytes
    // 보낸 간격보다 확인 간격이 훨씬 길어야 느린 망이다. 왕복이 길기만 하면 둘이 비슷하다. 사이의 값이면 앞의 판단을 둔다.
    if (d.frames < RATE_FRAMES) return
    if (d.ms > 1.5 * d.sentMs + JITTER_MS) this.msPerByte = d.ms / d.bytes
    else if (d.ms < d.sentMs + JITTER_MS) this.msPerByte = 0
  }

  /** 확인받지 못한 가장 오래된 프레임이 왕복보다 overMs 넘게 늦다. */
  late(overMs: number, now: number): boolean {
    const oldest = this.unacked[0]
    return oldest !== undefined && now - oldest.at > this.tripMs() + overMs
  }

  /** 거의 비운 뒤의 확인에도 남아 있던 장과 자기 장을 보내는 시간이 들어 있어, 느린 망에서는 뺀다. */
  private tripMs(): number {
    if (!this.trip) return 0
    const { now, before } = this.trip
    const best = before && before.ms < now.ms ? before : now
    return Math.max(0, best.ms - (this.kept + DRAINED + 1) * best.bytes * this.msPerByte)
  }

  get drained(): boolean {
    return this.pending <= this.kept + DRAINED
  }

  /** 쉬는 동안, 가장 오래된 프레임의 확인이 올 만한 시간의 두 배. */
  get patienceMs(): number {
    const rate = this.drain && this.drain.bytes > 0 ? this.drain.ms / this.drain.bytes : this.msPerByte
    return 2 * (this.unacked[0]?.bytes ?? 0) * rate
  }

  /** 기다려도 확인이 오지 않았다. 남은 것은 디코더가 붙들고 있는 것으로 본다. */
  stuck(now: number): void {
    this.kept = this.pending
    this.keptAt = now
  }
}
