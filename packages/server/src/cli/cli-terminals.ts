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

/** 기억하는 만든 터미널의 수. 넘으면 오래된 것부터 잊는다(잊은 터미널에는 입력하지 못한다). */
const MADE_MAX = 1000
/** 만든 터미널의 기록. 명령 원문 대신 비교용 해시만 둔다. */
const Made = z.object({ requestId: z.string(), hostId: z.string(), handle: z.string(), digest: z.string() })
type Made = z.infer<typeof Made>

const digest = (q: CliTerminalCreate) =>
  createHash('sha256')
    .update(JSON.stringify([q.worktreeId, q.title ?? null, q.command ?? null]))
    .digest('hex')

/** ms 안에 끝나지 않으면 undefined. */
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
 * pitter 명령의 터미널. 입력과 닫기는 pitter terminal create로 만든 터미널에만 되고, 거기서 에이전트가 돌면 막는다.
 * 사용자가 쓰는 셸과 다른 에이전트를 건드리지 않게 한다.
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
        // 이름을 붙이는 데만 쓴다. 못 읽어도 터미널은 낸다.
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
        throw new LookupError(400, '같은 요청 ID인데 워크트리, 제목, 명령이 처음과 다르다. 새로 만들지 않았다.')
      const host = this.hosts.summaries().find((h) => h.id === known.hostId)
      if (!host) throw new LookupError(404, '이 요청으로 터미널을 만든 기기가 이제 Pitter에 없다.')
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
      throw this.failed({ hostId, host }, e, '터미널을 만들지 못했다')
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
      throw this.failed({ hostId, host }, e, '터미널을 읽지 못했다')
    }
  }

  async send(id: string, q: CliTerminalSend, caller: CliCaller): Promise<void> {
    const at = await this.target(id, q.host, caller)
    await this.guard(at, id, '입력하지 않았다.')
    const keys = q.interrupt
      ? ({ interrupt: true } as const)
      : { ...(q.text === undefined ? {} : { text: q.text }), enter: q.enter }
    try {
      await this.deps.sendToTerminal(this.hosts.connection(at.hostId), id, keys)
    } catch (e) {
      if (e instanceof OrcaRpcError && e.code === 'input_rejected') {
        this.note(at.hostId, e)
        // orca는 글과 Enter를 따로 쓰므로 글만 들어갔을 수 있다.
        throw new LookupError(
          502,
          `${at.host}: 터미널이 입력을 다 받지 않았다. 일부만 들어갔을 수 있으니 읽어서 확인한다.`,
        )
      }
      throw this.failed(
        at,
        settled('terminal.send', e),
        '입력하다가 실패했다(일부만 들어갔을 수 있으니 읽어서 확인한다)',
      )
    }
  }

  async close(id: string, host: string | undefined, caller: CliCaller): Promise<CliTerminalClosed> {
    const at = await this.target(id, host, caller)
    await this.guard(at, id, '닫지 않았다.')
    try {
      const stopped = await this.deps.closeTerminalChecked(this.hosts.connection(at.hostId), id)
      return { hostId: at.hostId, host: at.host, id, stopped }
    } catch (e) {
      throw this.failed(at, settled('terminal.close', e), '닫지 못했다')
    }
  }

  /** 만든 터미널이고 에이전트가 없다고 확인됐을 때만 지나간다. */
  private async guard(at: At, id: string, refused: string): Promise<void> {
    const no = (why: string) => new LookupError(400, `${why} ${refused}`)
    if (!this.made().some((m) => m.hostId === at.hostId && m.handle === id))
      throw no('pitter terminal create로 만든 터미널이 아니어서')
    let occupant
    try {
      occupant = await within(this.deps.terminalOccupant(this.hosts.connection(at.hostId), id), this.guardTimeoutMs)
    } catch (e) {
      throw this.failed(at, e, `에이전트가 도는지 확인하지 못해 ${refused.slice(0, -1)}`)
    }
    // 명령이 포기한 뒤에 입력되지 않게, 늦으면 여기서 그만둔다.
    if (occupant === undefined)
      throw new LookupError(502, `${at.host}: 에이전트가 도는지 제때 확인하지 못해 ${refused}`)
    if (occupant === 'agent') throw no('에이전트가 도는 터미널이어서')
    if (occupant !== 'none') throw no('에이전트가 도는지 확인할 수 없어')
  }

  /** 살아 있는 터미널 하나. 끝난 터미널은 읽기만 해도 orca가 다시 시작할 수 있어 다루지 않는다. */
  private async target(id: string, host: string | undefined, caller: CliCaller): Promise<At> {
    const { hosts, rows } = await this.lookup.readAll(this.lookup.pick(host), async (h) => {
      const { terminals, truncated } = await this.deps.listTerminalsPage(this.hosts.connection(h.id))
      return {
        rows: terminals.filter((t) => t.live && t.handle === id).map(() => ({ hostId: h.id, host: h.name })),
        truncated,
      }
    })
    if (rows.length) {
      const at = only(rows, '터미널')
      allow(caller, at)
      return at
    }
    const missed = hosts.filter((h) => h.error || h.truncated).map((h) => h.name)
    throw new LookupError(
      404,
      `살아 있는 터미널이 없다: ${id}${missed.length ? `. 다 읽지 못한 기기: ${missed.join(', ')}` : ''}`,
    )
  }

  /** 목록에 보일 값. 늦거나 확인하지 못하면 null이다. */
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

  /** 명령과 입력한 글이 섞일 수 있는 원문은 남기지 않는다. */
  private note(hostId: string, e: unknown): void {
    const code =
      e instanceof OrcaRpcError ? ` ${e.method} ${e.code}` : e instanceof UnexpectedOrcaResponse ? ` ${e.method}` : ''
    this.log(`터미널 명령 실패: ${hostId.slice(0, 8)}: ${e instanceof Error ? e.constructor.name : typeof e}${code}`)
  }

  private failed(at: At, e: unknown, what: string): LookupError {
    this.note(at.hostId, e)
    if (e instanceof SendOutcomeUnknown) return new LookupError(504, `${at.host}: 처리됐는지 알 수 없다.`)
    return new LookupError(502, `${at.host}: ${what}. ${reason(e)}`)
  }
}
