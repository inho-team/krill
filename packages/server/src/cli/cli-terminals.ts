import { createHash } from 'node:crypto'
import { OrcaRpcError, SendOutcomeUnknown, UnexpectedOrcaResponse } from '@pitter/orca-client'
import type {
  CliHostReport,
  CliTerminal,
  CliTerminalClosed,
  CliTerminalCreate,
  CliTerminalMade,
  CliTerminalRead,
  CliTerminalSend,
} from '@pitter/protocol'
import * as z from 'zod'
import { allow, type CliCaller } from '../callers/cli-caller.js'
import { only, type CliLookup } from '../callers/cli-lookup.js'
import { LookupError } from '../shared/errors.js'
import { type At } from '../callers/cli-caller.js'
import { reason, settled } from '../shared/errors.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { Store } from '../storage/store.js'

/** Number of created terminals remembered. Beyond it the oldest are forgotten (a forgotten terminal cannot be typed into). */
const MADE_MAX = 1000
/** Records of created terminals. Keeps only a hash for comparison instead of the command text. */
const Made = z.object({ requestId: z.string(), hostId: z.string(), handle: z.string(), digest: z.string() })
type Made = z.infer<typeof Made>

const digest = (q: CliTerminalCreate) =>
  createHash('sha256')
    .update(JSON.stringify([q.worktreeId, q.title ?? null, q.command ?? null]))
    .digest('hex')

/** undefined if it does not finish within ms. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Terminals for the pitter command. Typing and closing work only on terminals made with pitter terminal create, and are blocked while an agent runs there.
 * This keeps it away from the user's own shells and other agents.
 */
export class CliTerminals {
  constructor(
    private readonly hosts: HostsService,
    private readonly lookup: CliLookup,
    private readonly deps: OrcaDeps,
    private readonly store: Store,
    private readonly log: (line: string) => void,
    private readonly agentTimeoutMs = 3000,
    private readonly guardTimeoutMs = 15_000,
  ) {}

  async list(q: {
    host?: string | undefined
    worktree?: string | undefined
  }): Promise<{ hosts: CliHostReport[]; terminals: CliTerminal[] }> {
    const made = new Set(this.made().map((m) => `${m.hostId}\0${m.handle}`))
    const { hosts, rows } = await this.lookup.readAll(this.lookup.pick(q.host), async (h) => {
      const conn = this.hosts.connection(h.id)
      const [page, trees] = await Promise.all([
        this.deps.listTerminalsPage(conn),
        // Used only to attach names. If it cannot be read, the terminals are still returned.
        this.hosts.worktrees(h.id).catch(() => ({ repos: [], worktrees: [] })),
      ])
      const live = page.terminals.filter((t) => t.live && (q.worktree === undefined || t.worktreeId === q.worktree))
      const rows = await Promise.all(
        live.map(async (t): Promise<CliTerminal> => {
          const w = trees.worktrees.find((x) => x.id === t.worktreeId)
          return {
            hostId: h.id,
            host: h.name,
            id: t.handle,
            worktreeId: t.worktreeId,
            repo: trees.repos.find((r) => r.id === w?.repoId)?.name ?? null,
            workspace: w ? (w.displayName ?? w.branch) : null,
            title: t.title || null,
            made: made.has(`${h.id}\0${t.handle}`),
            agent: await this.hasAgent(h.id, t.handle),
          }
        }),
      )
      return { rows, truncated: page.truncated }
    })
    return { hosts, terminals: rows }
  }

  async create(q: CliTerminalCreate, caller: CliCaller): Promise<CliTerminalMade> {
    const known = this.made().find((m) => m.requestId === q.requestId)
    if (known) {
      if (known.digest !== digest(q))
        throw new LookupError(
          400,
          'Same request ID, but the worktree, title or command differs from the first time. No new terminal was created.',
        )
      const host = this.hosts.summaries().find((h) => h.id === known.hostId)
      if (!host) throw new LookupError(404, 'The device where this request created a terminal is no longer in Pitter.')
      allow(caller, { hostId: host.id, host: host.name })
      return { hostId: host.id, host: host.name, id: known.handle, requestId: q.requestId }
    }
    const { hostId, host } = await this.lookup.worktree(q.worktreeId, q.host)
    allow(caller, { hostId, host })
    try {
      const { handle } = await this.deps
        .createTerminalOnce(this.hosts.connection(hostId), {
          worktreeId: q.worktreeId,
          requestId: q.requestId,
          adopt: q.retry,
          ...(q.title === undefined ? {} : { title: q.title }),
          ...(q.command === undefined ? {} : { command: q.command }),
        })
        .catch((e: unknown) => {
          throw settled('terminal.create', e)
        })
      this.remember({ requestId: q.requestId, hostId, handle, digest: digest(q) })
      return { hostId, host, id: handle, requestId: q.requestId }
    } catch (e) {
      throw this.failed({ hostId, host }, e, 'Could not create the terminal')
    }
  }

  async read(
    id: string,
    q: { limit: number; screen: boolean; host?: string | undefined },
    caller: CliCaller,
  ): Promise<CliTerminalRead> {
    const { hostId, host } = await this.target(id, q.host, caller)
    try {
      const r = await this.deps.readTerminal(this.hosts.connection(hostId), {
        handle: id,
        limit: q.limit,
        screen: q.screen,
      })
      return { hostId, host, id, ...r }
    } catch (e) {
      throw this.failed({ hostId, host }, e, 'Could not read the terminal')
    }
  }

  async send(id: string, q: CliTerminalSend, caller: CliCaller): Promise<void> {
    const at = await this.target(id, q.host, caller)
    await this.guard(at, id, 'Nothing was typed.')
    const keys = q.interrupt
      ? ({ interrupt: true } as const)
      : { ...(q.text === undefined ? {} : { text: q.text }), enter: q.enter }
    try {
      await this.deps.sendToTerminal(this.hosts.connection(at.hostId), id, keys)
    } catch (e) {
      if (e instanceof OrcaRpcError && e.code === 'input_rejected') {
        this.note(at.hostId, e)
        // orca writes the text and Enter separately, so only the text may have gone in.
        throw new LookupError(
          502,
          `${at.host}: the terminal did not accept all of the input. Part of it may have gone in, so read the terminal to check.`,
        )
      }
      throw this.failed(
        at,
        settled('terminal.send', e),
        'Typing failed (part of it may have gone in, so read the terminal to check)',
      )
    }
  }

  async close(id: string, host: string | undefined, caller: CliCaller): Promise<CliTerminalClosed> {
    const at = await this.target(id, host, caller)
    await this.guard(at, id, 'It was not closed.')
    try {
      const stopped = await this.deps.closeTerminalChecked(this.hosts.connection(at.hostId), id)
      return { hostId: at.hostId, host: at.host, id, stopped }
    } catch (e) {
      throw this.failed(at, settled('terminal.close', e), 'Could not close it')
    }
  }

  /** Passes only when the terminal was created here and is confirmed to have no agent. */
  private async guard(at: At, id: string, refused: string): Promise<void> {
    const no = (why: string) => new LookupError(400, `${why} ${refused}`)
    if (!this.made().some((m) => m.hostId === at.hostId && m.handle === id))
      throw no('This terminal was not created with pitter terminal create.')
    let occupant
    try {
      occupant = await within(this.deps.terminalOccupant(this.hosts.connection(at.hostId), id), this.guardTimeoutMs)
    } catch (e) {
      throw this.failed(at, e, `Could not check whether an agent is running there. ${refused.slice(0, -1)}`)
    }
    // If this is late, stop here so nothing is typed after the command has given up.
    if (occupant === undefined)
      throw new LookupError(502, `${at.host}: could not check in time whether an agent is running there. ${refused}`)
    if (occupant === 'agent') throw no('An agent is running in this terminal.')
    if (occupant !== 'none') throw no('It cannot be confirmed whether an agent is running there.')
  }

  /** One live terminal. orca may restart an ended terminal just by reading it, so those are not touched. */
  private async target(id: string, host: string | undefined, caller: CliCaller): Promise<At> {
    const { hosts, rows } = await this.lookup.readAll(this.lookup.pick(host), async (h) => {
      const { terminals, truncated } = await this.deps.listTerminalsPage(this.hosts.connection(h.id))
      return {
        rows: terminals.filter((t) => t.live && t.handle === id).map(() => ({ hostId: h.id, host: h.name })),
        truncated,
      }
    })
    if (rows.length) {
      const at = only(rows, 'terminal')
      allow(caller, at)
      return at
    }
    const missed = hosts.filter((h) => h.error || h.truncated).map((h) => h.name)
    throw new LookupError(
      404,
      `No live terminal: ${id}${missed.length ? `. Devices not fully read: ${missed.join(', ')}` : ''}`,
    )
  }

  /** The value shown in the list. null if it is late or cannot be checked. */
  private async hasAgent(hostId: string, handle: string): Promise<boolean | null> {
    const asked = this.deps.terminalOccupant(this.hosts.connection(hostId), handle).catch(() => undefined)
    const found = await within(asked, this.agentTimeoutMs)
    return found === undefined || found === 'unknown' ? null : found === 'agent'
  }

  private made(): Made[] {
    return this.store.cliTerminals.list().flatMap((d) => {
      const r = Made.safeParse(d)
      return r.success ? [r.data] : []
    })
  }

  private remember(m: Made): void {
    this.store.transaction(() => {
      this.store.cliTerminals.save(m.requestId, m, Date.now())
      const all = this.store.cliTerminals.list() as { requestId: string }[]
      for (const old of all.slice(0, Math.max(0, all.length - MADE_MAX))) this.store.cliTerminals.delete(old.requestId)
    })
  }

  /** Raw text that may contain commands and typed input is not kept. */
  private note(hostId: string, e: unknown): void {
    const code =
      e instanceof OrcaRpcError ? ` ${e.method} ${e.code}` : e instanceof UnexpectedOrcaResponse ? ` ${e.method}` : ''
    this.log(
      `terminal command failed: ${hostId.slice(0, 8)}: ${e instanceof Error ? e.constructor.name : typeof e}${code}`,
    )
  }

  private failed(at: At, e: unknown, what: string): LookupError {
    this.note(at.hostId, e)
    if (e instanceof SendOutcomeUnknown)
      return new LookupError(504, `${at.host}: it is unknown whether this was processed.`)
    return new LookupError(502, `${at.host}: ${what}. ${reason(e)}`)
  }
}
