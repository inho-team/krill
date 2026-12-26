import { AgentState, type ProgramStatusReport as StatusReport } from '@pitter/protocol'
import * as z from 'zod'

// The code that reads the signal is in the shared module. Only the part that remembers the last state per terminal lives here.
export {
  parseProgramStatus as parseStatus,
  PROGRAM_STATUS_REPLY as STATUS_REPLY,
  type ProgramStatusReport as StatusReport,
} from '@pitter/protocol'

/** The shape stored in session.json. asks are requests with an id (blocked). */
const SavedStatus = z.object({ root: AgentState.optional(), asks: z.record(z.string(), AgentState).optional() })
export type SavedStatus = z.infer<typeof SavedStatus>

const MAX_ASKS = 256

/** The last state of the programs running in one terminal. */
export class AgentStatus {
  private root: AgentState | undefined
  private readonly asks: Map<string, AgentState>

  /** Read from a file, so the shape may differ. If it does, discard it. */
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

  /** The program ended. */
  reset(): void {
    this.root = undefined
    this.asks.clear()
  }

  /** The state to show. The program's own request or error comes first, then the oldest request. */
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
