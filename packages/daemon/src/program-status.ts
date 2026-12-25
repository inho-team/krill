import { AgentState, type ProgramStatusReport as StatusReport } from '@pitter/protocol'
import * as z from 'zod'

// 신호를 읽는 코드는 공용 모듈에 있다. 여기에는 터미널마다 마지막 상태를 기억하는 부분만 둔다.
export {
  parseProgramStatus as parseStatus,
  PROGRAM_STATUS_REPLY as STATUS_REPLY,
  type ProgramStatusReport as StatusReport,
} from '@pitter/protocol'

/** session.json에 저장하는 모양. asks는 id가 붙은 요청(blocked)이다. */
const SavedStatus = z.object({ root: AgentState.optional(), asks: z.record(z.string(), AgentState).optional() })
export type SavedStatus = z.infer<typeof SavedStatus>

const MAX_ASKS = 256

/** 터미널 하나에서 도는 프로그램의 마지막 상태. */
export class AgentStatus {
  private root: AgentState | undefined
  private readonly asks: Map<string, AgentState>

  /** 파일에서 읽은 값이라 모양이 다를 수 있다. 다르면 버린다. */
  constructor(saved?: unknown) {
    const { root, asks } = SavedStatus.safeParse(saved).data ?? {}
    this.root = root
    this.asks = new Map(Object.entries(asks ?? {}))
  }

  apply({ id, state, ...text }: StatusReport, now: number): void {
    if (id === undefined) {
      if (state === 'clear') this.reset()
      else this.root = { state, ...text, at: this.root?.state === state ? this.root.at : now }
      return
    }
    if (state === 'blocked') {
      const at = this.asks.get(id)?.at ?? now
      if (!this.asks.has(id) && this.asks.size >= MAX_ASKS) this.asks.delete(this.asks.keys().next().value!)
      this.asks.set(id, { state, ...text, at })
      return
    }
    this.asks.delete(id)
    if (state !== 'clear') return
    for (const key of this.asks.keys()) if (key.startsWith(`${id}/`)) this.asks.delete(key)
  }

  /** 프로그램이 끝났다. */
  reset(): void {
    this.root = undefined
    this.asks.clear()
  }

  /** 보일 상태. 프로그램 자신의 요청이나 오류, 그다음 가장 오래된 요청을 앞세운다. */
  get current(): AgentState | undefined {
    if (this.root?.state === 'blocked' || this.root?.state === 'error') return this.root
    return this.asks.values().next().value ?? this.root
  }

  get saved(): SavedStatus | undefined {
    if (!this.root && this.asks.size === 0) return undefined
    return {
      ...(this.root ? { root: this.root } : {}),
      ...(this.asks.size ? { asks: Object.fromEntries(this.asks) } : {}),
    }
  }
}
