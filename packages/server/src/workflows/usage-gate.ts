import type { EngineUsage, Member, PitterSettings } from '@pitter/protocol'
import type { Allowance } from './workflow-engine.js'

/** Usage older than this is dropped so stale numbers do not block work. */
const FRESH_MS = 15 * 60_000

/** Decides from the engine usage last read on each device whether new work may be handed out. */
export class UsageGate {
  private readonly seen = new Map<string, { at: number; engines: EngineUsage[] }>()
  private readonly claimed = new Set<string>()

  constructor(
    private readonly settings: () => PitterSettings['usage'],
    private readonly now: () => number = Date.now,
  ) {}

  wanted(): boolean {
    const s = this.settings()
    return s.handoff || s.stopAt50
  }

  /** true if this is the first reading of this device. */
  claim(hostId: string): boolean {
    if (this.claimed.has(hostId)) return false
    this.claimed.add(hostId)
    return true
  }

  set(hostId: string, engines: EngineUsage[]): void {
    this.claimed.add(hostId)
    this.seen.set(hostId, { at: this.now(), engines })
  }

  allowance(hostId: string, engine: Member['engine']): Allowance {
    const got = this.seen.get(hostId)
    if (!got || this.now() - got.at > FRESH_MS) return 'ok'
    // A window whose reset time has passed is already empty.
    const windows = (got.engines.find((e) => e.engine === engine)?.windows ?? []).filter(
      (w) => w.resetsAt === undefined || w.resetsAt > this.now(),
    )
    const s = this.settings()
    if (s.handoff && windows.some((w) => w.usedPercent >= 100)) return 'full'
    if (s.stopAt50 && windows.some((w) => w.kind === 'weekly' && w.usedPercent >= 50)) return 'paused'
    return 'ok'
  }
}
