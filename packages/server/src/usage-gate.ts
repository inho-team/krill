import type { EngineUsage, Member, PitterSettings } from '@pitter/protocol'
import type { Allowance } from './workflow-engine.js'

/** 오래된 사용량으로 일을 막지 않게 이 시간이 지나면 버린다. */
const FRESH_MS = 15 * 60_000

/** 기기마다 마지막으로 읽은 엔진 사용량으로 새 일을 맡겨도 되는지 정한다. */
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

  /** 이 기기를 처음 읽는 것이면 true. */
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
    // 초기화 시각이 지난 창은 이미 비워졌다.
    const windows = (got.engines.find((e) => e.engine === engine)?.windows ?? []).filter(
      (w) => w.resetsAt === undefined || w.resetsAt > this.now(),
    )
    const s = this.settings()
    if (s.handoff && windows.some((w) => w.usedPercent >= 100)) return 'full'
    if (s.stopAt50 && windows.some((w) => w.kind === 'weekly' && w.usedPercent >= 50)) return 'paused'
    return 'ok'
  }
}
