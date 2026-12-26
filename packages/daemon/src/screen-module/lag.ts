/** How many frames may remain when draining. Resuming with more left would toggle on and off for every frame, and the app would put all spare bandwidth into one frame and fall further behind. */
const DRAINED = 1
/** How often to find out again how many frames are held. Each time, the screen pauses briefly (about 0.2 s). */
const KEPT_MS = 10_000
/** The speed is measured only if at least this many acks arrive during a pause. */
const RATE_FRAMES = 3

/** If the gap between sends is longer than this, there was a pause in between. */
const PAUSE_MS = 50
/** How much the interval between acks jitters. */
const JITTER_MS = 20

type Frame = { at: number; bytes: number }
type Trip = { ms: number; bytes: number }

/** Measures how late a screen sends its acks. All times are in milliseconds. */
export class Lag {
  private readonly unacked: Frame[] = []
  /** The fastest send-to-ack time. Looks only at the current and previous windows, so it follows network changes while viewing. */
  private trip: { since: number; now: Trip; before: Trip | undefined } | undefined
  /** Acks received during this pause. No new frames go out, so the network speed shows. */
  private drain:
    | { ackedAt: number; sentAt: number; lastAt: number; frames: number; ms: number; sentMs: number; bytes: number }
    | undefined
  /** Time to send 1 byte on a slow network. 0 if it is not slow. */
  private msPerByte = 0
  /** How many frames the decoder appears to be holding. */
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
    // Counting frames sent before the previous pause together with later ones would mix the pause into the send interval.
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
    // It is a slow network only if the ack interval is much longer than the send interval. With just a long round trip, the two are similar. For values in between, keep the previous verdict.
    if (d.frames < RATE_FRAMES) return
    if (d.ms > 1.5 * d.sentMs + JITTER_MS) this.msPerByte = d.ms / d.bytes
    else if (d.ms < d.sentMs + JITTER_MS) this.msPerByte = 0
  }

  /** The oldest unacked frame is later than the round trip by more than overMs. */
  late(overMs: number, now: number): boolean {
    const oldest = this.unacked[0]
    return oldest !== undefined && now - oldest.at > this.tripMs() + overMs
  }

  /** Even an ack after almost draining includes the time to send the remaining frames and its own, so subtract it on slow networks. */
  private tripMs(): number {
    if (!this.trip) return 0
    const { now, before } = this.trip
    const best = before && before.ms < now.ms ? before : now
    return Math.max(0, best.ms - (this.kept + DRAINED + 1) * best.bytes * this.msPerByte)
  }

  get drained(): boolean {
    return this.pending <= this.kept + DRAINED
  }

  /** During a pause, twice the time by which the ack of the oldest frame should have arrived. */
  get patienceMs(): number {
    const rate = this.drain && this.drain.bytes > 0 ? this.drain.ms / this.drain.bytes : this.msPerByte
    return 2 * (this.unacked[0]?.bytes ?? 0) * rate
  }

  /** No ack came after waiting. Treat what remains as held by the decoder. */
  stuck(now: number): void {
    this.kept = this.pending
    this.keptAt = now
  }
}
