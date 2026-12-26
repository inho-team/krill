import { randomUUID } from 'node:crypto'
import { OrcaRpcError } from '@pitter/orca-client'
import { flat, type BrowserSpaceView } from '@pitter/protocol'
import type { Resumed } from './browser-agent.js'

type Session = NonNullable<BrowserSpaceView['session']>

const RETRY_MS = 30_000
const ROOTS_MAX = 500

/** Finds the session that created a space and tells that chat when the user has answered. */
export class BrowserSessions {
  /** Session ID written by the command → the ID shown in lists. null if orca does not know the session. */
  private readonly roots = new Map<string, string | null>()
  private readonly asking = new Map<string, Promise<string | null>>()
  private readonly failed = new Map<string, number>()

  constructor(
    private readonly opts: {
      /** The device that called the command. Browser commands are called only on this computer. */
      local: () => string | undefined
      root: (hostId: string, me: string) => Promise<string>
      isChat: (hostId: string, sessionId: string) => boolean
      /** Session of the member assigned to the ticket. */
      assignee: (ticket: string) => Session | undefined
      send: (hostId: string, sessionId: string, text: string, requestId: string) => Promise<unknown>
      /** A session became known. */
      changed: () => void
      now?: () => number
      log: (line: string) => void
    },
  ) {}

  /** The session known now. If unknown, starts asking and calls changed once known. */
  of(me: string | undefined): Session | undefined {
    const hostId = this.opts.local()
    if (!me || !hostId) return undefined
    const root = this.roots.get(me)
    if (root === undefined && (this.failed.get(me) ?? -Infinity) + RETRY_MS <= this.now())
      this.ask(hostId, me).catch(() => {})
    return root ? { hostId, sessionId: root } : undefined
  }

  /** Contains no address or page content. The agent hears the detailed answer with wait. */
  async tell(s: Resumed): Promise<void> {
    try {
      const to = await this.target(s)
      if (!to) return this.opts.log(`browser space ${s.id}: no chat to tell`)
      const what = s.why === 'handoff' ? 'finished with and returned' : 'answered the request of'
      await this.opts.send(
        to.hostId,
        to.sessionId,
        `[pitter] The user ${what} browser space "${flat(s.name)}" (${s.id}). Get the result with pitter browser wait ${s.id} and continue what you were doing.`,
        randomUUID(),
      )
    } catch (e) {
      this.note(e)
    }
  }

  /** If the session is known, tells only that chat. Looks for the ticket's assignee only when the session is unknown. */
  private async target({ me, ticket }: Resumed): Promise<Session | undefined> {
    const hostId = this.opts.local()
    const root = me && hostId ? (this.roots.get(me) ?? (await this.ask(hostId, me))) : null
    const to = root && hostId ? { hostId, sessionId: root } : ticket ? this.opts.assignee(ticket) : undefined
    return to && this.opts.isChat(to.hostId, to.sessionId) ? to : undefined
  }

  private ask(hostId: string, me: string): Promise<string | null> {
    const going = this.asking.get(me)
    if (going) return going
    const work = this.opts
      .root(hostId, me)
      .catch((e: unknown) => {
        if (e instanceof OrcaRpcError && e.code === 'agent_unknown') return null
        this.failed.set(me, this.now())
        this.note(e)
        throw e
      })
      .then((root) => {
        this.failed.delete(me)
        this.roots.set(me, root)
        if (this.roots.size > ROOTS_MAX) this.roots.delete(this.roots.keys().next().value!)
        if (root) this.opts.changed()
        return root
      })
      .finally(() => this.asking.delete(me))
    this.asking.set(me, work)
    return work
  }

  private now(): number {
    return (this.opts.now ?? Date.now)()
  }

  /** Raw text that may contain addresses or the body is not kept. */
  private note(e: unknown): void {
    const code = e instanceof OrcaRpcError ? ` ${e.method} ${e.code}` : ''
    this.opts.log(
      `could not reach the session of a browser space: ${e instanceof Error ? e.constructor.name : typeof e}${code}`,
    )
  }
}
