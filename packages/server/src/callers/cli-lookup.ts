import { realpath } from 'node:fs'
import { promisify } from 'node:util'
import { OrcaRpcError, UnexpectedOrcaResponse, type OpenAgent } from '@pitter/orca-client'
import {
  CLI_SESSION_STATUSES,
  type CliHere,
  type CliHost,
  type CliHostReport,
  type CliSession,
  type CliSessionDetail,
  type CliWorktree,
  type HostSummary,
} from '@pitter/protocol'
import type { CliCaller } from './cli-caller.js'
import { contains, depthBelow } from './cli-paths.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { LookupError } from '../shared/errors.js'
import { type At } from './cli-caller.js'

/** One device did not answer within the time limit. */
class Timeout extends Error {}

// Shorter than the command's limit (10 seconds), so the other results come back even if one device hangs.
const HOST_TIMEOUT_MS = 7000

const realpathNative = promisify(realpath.native)
/** The path with links resolved. If it does not exist, the path as given. */
const real = (path: string) => realpathNative(path).catch(() => path)

/** If only one device has it, that one. Several open places on one device are the same session. */
export function only<T extends At>(found: T[], what: string): T {
  const ids = [...new Set(found.map((f) => f.hostId))]
  if (ids.length > 1)
    throw new LookupError(
      400,
      `The same ${what} was found on several devices. Choose one with --host: ${ids.join(', ')}`,
    )
  return found[0]!
}

const order = (s: CliSession) => CLI_SESSION_STATUSES.indexOf(s.status)

/** Lookups for the pitter command. Reads several devices together and reports the ones it could not read along with the results. */
export class CliLookup {
  constructor(
    private readonly service: HostsService,
    private readonly log: (line: string) => void,
    private readonly timeoutMs = HOST_TIMEOUT_MS,
  ) {}

  /** A command called from this computer. */
  local(): CliCaller {
    return { hostId: this.service.summaries().find((h) => h.isLocal)?.id, local: true, everywhere: true }
  }

  /** isLocal marks the device that called the command. */
  hosts(caller: CliCaller): CliHost[] {
    return this.service.summaries().map((h) => ({
      id: h.id,
      name: h.name,
      isLocal: h.id === caller.hostId,
      state: h.state,
      ...(h.appVersion === undefined ? {} : { appVersion: h.appVersion }),
    }))
  }

  async worktrees(q: {
    host?: string | undefined
    repo?: string | undefined
  }): Promise<{ hosts: CliHostReport[]; worktrees: CliWorktree[] }> {
    const { hosts, rows } = await this.readAll(this.pick(q.host), (h) => this.worktreesOf(h))
    return {
      hosts,
      worktrees: rows
        .filter((r) => !r.hidden && (q.repo === undefined || r.repoId === q.repo || r.worktree.repo === q.repo))
        .map((r) => r.worktree),
    }
  }

  /** One worktree. If it is on several devices, does not choose. */
  async worktree(id: string, host?: string): Promise<CliWorktree> {
    const { hosts, worktrees } = await this.worktrees({ host })
    const found = worktrees.filter((w) => w.id === id)
    if (found.length) return only(found, 'worktree')
    const missed = hosts.filter((h) => h.error || h.truncated).map((h) => h.name)
    throw new LookupError(
      404,
      `No such worktree: ${id}${missed.length ? `. Devices not fully read: ${missed.join(', ')}` : ''}`,
    )
  }

  /** The deepest worktree on the calling device that contains the calling folder. */
  async current(here: CliHere, caller: CliCaller): Promise<CliWorktree> {
    const mine = this.service.summaries().filter((h) => h.id === caller.hostId)
    if (!mine.length)
      throw new LookupError(
        404,
        caller.local
          ? 'orca on this computer is not connected to Pitter.'
          : 'This device is not registered with Pitter.',
      )
    const { rows, hosts } = await this.readAll(mine, (h) => this.worktreesOf(h))
    const all = await Promise.all(
      rows.map(async ({ worktree }) => {
        // Links on other devices cannot be resolved here. Compare both forms of the calling folder instead.
        const root = caller.local ? await real(worktree.path) : worktree.path
        const inside = [here.real, here.cwd].find((p) => contains(root, p))
        return { worktree, root, inside }
      }),
    )
    const around = all.flatMap(({ inside, ...w }) => (inside === undefined ? [] : [{ ...w, inside }]))
    const longest = Math.max(...around.map((w) => w.root.length))
    const deepest = around.filter((w) => w.root.length === longest)
    const found = deepest.map((w) => w.worktree)
    // orca hides some worktrees from the list. When called inside one, do not answer with the outer worktree as the current location.
    const top = deepest[0]
    const unlisted =
      top && here.linked !== undefined && depthBelow(here.linked, here.real) < depthBelow(top.root, top.inside)
        ? here.linked
        : undefined
    if (!found[0] || unlisted) {
      const cut = hosts.filter((h) => h.truncated).map((h) => h.name)
      if (cut.length)
        throw new LookupError(
          502,
          `${cut.join(', ')}: the worktree list is long and only part of it was read. The current worktree cannot be determined.`,
        )
      throw new LookupError(
        404,
        unlisted
          ? `The worktree of the current folder is not in orca's list (it may be hidden): ${unlisted}`
          : 'The current folder is not a worktree managed by orca.',
      )
    }
    if (found.length > 1)
      throw new LookupError(400, `Several worktrees share the same folder: ${found.map((w) => w.id).join(', ')}`)
    return found[0]
  }

  /** me is looked up on the caller's device. Without a caller, it is unknown who I am. */
  async sessions(
    q: {
      host?: string | undefined
      worktree?: string | undefined
      status?: CliSession['status'] | undefined
      me?: string | undefined
    },
    caller?: CliCaller,
  ): Promise<{ hosts: CliHostReport[]; sessions: CliSession[]; self: string | null }> {
    const { hosts, rows, self } = await this.details(q.host, q.me, caller)
    return {
      hosts,
      self,
      sessions: rows
        .filter(
          (s) => (q.worktree === undefined || s.worktreeId === q.worktree) && (!q.status || s.status === q.status),
        )
        .map(({ lastMessage: _lastMessage, ...s }) => s),
    }
  }

  /** If the same session is open in several places, returns all of them. */
  async session(
    id: string,
    host?: string,
    me?: string,
    caller?: CliCaller,
  ): Promise<{ hosts: CliHostReport[]; sessions: CliSessionDetail[]; self: string | null }> {
    const { hosts, rows, self } = await this.details(host, me, caller)
    const sessions = rows.filter((s) => s.id === id)
    if (!sessions.length) {
      const missed = hosts.filter((h) => h.error).map((h) => h.name)
      throw new LookupError(
        404,
        `No such session: ${id}${missed.length ? `. Devices not read: ${missed.join(', ')}` : ''}`,
      )
    }
    return { hosts, sessions, self }
  }

  private async details(host?: string, me?: string, caller?: CliCaller) {
    const [r, root] = await Promise.all([
      this.readAll(this.pick(host), async (h) => {
        const { agents, truncated } = await this.service.openAgents(h.id)
        return { rows: agents.map((a) => detail(h, a)), truncated }
      }),
      this.rootOf(me, caller),
    ])
    return {
      hosts: r.hosts,
      rows: r.rows.sort((a, b) => order(a) - order(b) || b.updatedAt - a.updatedAt),
      // Even if the first ID could not be asked for, the same ID in the list is me. Otherwise unknown (null).
      self: root ?? (r.rows.some((s) => s.id === me) ? (me ?? null) : null),
    }
  }

  /** The list ID of the session that called the command. Asks the calling device. */
  private async rootOf(me: string | undefined, caller: CliCaller | undefined): Promise<string | undefined> {
    const host = this.service.summaries().find((h) => h.id === caller?.hostId && h.state === 'connected')
    if (!me || !host) return undefined
    try {
      return await this.limit(this.service.agentRoot(host.id, me))
    } catch (e) {
      this.why(host, e)
      return undefined
    }
  }

  private async worktreesOf(h: HostSummary) {
    const { repos, worktrees, truncated } = await this.service.worktrees(h.id)
    const rows = repos.flatMap((r) =>
      worktrees
        .filter((w) => w.repoId === r.id)
        .sort((a, b) => Number(b.isMain) - Number(a.isMain))
        .map((w) => ({
          repoId: r.id,
          hidden: r.hidden,
          worktree: {
            hostId: h.id,
            host: h.name,
            id: w.id,
            repo: r.name,
            name: w.displayName ?? w.branch,
            branch: w.branch,
            path: w.path,
            isMain: w.isMain,
          } satisfies CliWorktree,
        })),
    )
    return { rows, truncated }
  }

  /** The device to look up. ID comes first; if names overlap, does not choose. */
  pick(host?: string): HostSummary[] {
    const all = this.service.summaries()
    if (!all.length) throw new LookupError(404, 'No devices are registered. Connect a device in Pitter first.')
    if (host === undefined) return all
    const byId = all.filter((h) => h.id === host)
    const found = byId.length ? byId : all.filter((h) => h.name === host)
    if (!found.length) throw new LookupError(404, `No such device: ${host}`)
    if (found.length > 1)
      throw new LookupError(
        400,
        `Several devices are named ${host}. Choose one by ID: ${found.map((h) => h.id).join(', ')}`,
      )
    return found
  }

  /** Reads the devices at the same time. It fails only if none could be read. */
  async readAll<T>(
    hosts: HostSummary[],
    read: (h: HostSummary) => Promise<{ rows: T[]; truncated: boolean }>,
  ): Promise<{ hosts: CliHostReport[]; rows: T[] }> {
    const results = await Promise.all(
      hosts.map(async (h): Promise<{ report: CliHostReport; rows: T[] }> => {
        const base = { id: h.id, name: h.name }
        if (h.state !== 'connected') {
          const error = h.state === 'connecting' ? 'Still connecting.' : 'Disconnected.'
          return { report: { ...base, error }, rows: [] }
        }
        try {
          const { rows, truncated } = await this.limit(read(h))
          return { report: { ...base, ...(truncated ? { truncated } : {}) }, rows }
        } catch (e) {
          return { report: { ...base, error: this.why(h, e) }, rows: [] }
        }
      }),
    )
    const reports = results.map((r) => r.report)
    if (reports.every((r) => r.error))
      throw new LookupError(502, reports.map((r) => `${r.name}: ${r.error}`).join(' / '))
    return { hosts: reports, rows: results.flatMap((r) => r.rows) }
  }

  private async limit<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Timeout()), this.timeoutMs)
    })
    try {
      return await Promise.race([work, late])
    } finally {
      clearTimeout(timer)
    }
  }

  /** The reason shown to the command. Raw text that may contain addresses is not given out. */
  private why(h: HostSummary, e: unknown): string {
    this.log(`lookup failed: ${h.id.slice(0, 8)}: ${e instanceof Error ? e.constructor.name : typeof e}`)
    if (e instanceof Timeout) return `Did not answer within ${this.timeoutMs / 1000} seconds.`
    if (e instanceof OrcaRpcError && e.code === 'method_not_found')
      return 'orca does not know this lookup. Update orca on that device.'
    if (e instanceof OrcaRpcError || e instanceof UnexpectedOrcaResponse) return e.message
    return 'Could not be read.'
  }
}

const detail = (h: HostSummary, a: OpenAgent): CliSessionDetail => ({
  hostId: h.id,
  host: h.name,
  id: a.sessionId,
  kind: a.kind,
  agent: a.agent,
  status: a.status,
  repo: a.repo,
  workspace: a.workspace,
  worktreeId: a.worktreeId,
  title: a.title,
  updatedAt: a.updatedAt,
  lastMessage: a.lastMessage,
})
