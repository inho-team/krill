import { randomUUID } from 'node:crypto'
import { OrcaRpcError } from '@pitter/orca-client'
import { flat, type BrowserSpaceView } from '@pitter/protocol'
import type { Resumed } from './browser-agent.js'

type Session = NonNullable<BrowserSpaceView['session']>

const RETRY_MS = 30_000
const ROOTS_MAX = 500

/** 공간을 만든 세션을 찾고, 사용자가 답한 소식을 그 채팅에 알린다. */
export class BrowserSessions {
  /** 명령이 적은 세션 ID → 목록에 나오는 ID. null이면 orca가 모르는 세션이다. */
  private readonly roots = new Map<string, string | null>()
  private readonly asking = new Map<string, Promise<string | null>>()
  private readonly failed = new Map<string, number>()

  constructor(
    private readonly opts: {
      /** 명령을 부른 기기. 브라우저 명령은 이 컴퓨터에서만 부른다. */
      local: () => string | undefined
      root: (hostId: string, me: string) => Promise<string>
      isChat: (hostId: string, sessionId: string) => boolean
      /** 티켓 담당 팀원의 세션. */
      assignee: (ticket: string) => Session | undefined
      send: (hostId: string, sessionId: string, text: string, requestId: string) => Promise<unknown>
      /** 세션을 새로 알게 됐다. */
      changed: () => void
      now?: () => number
      log: (line: string) => void
    },
  ) {}

  /** 지금 아는 세션. 모르면 묻기 시작하고, 알게 되면 changed를 부른다. */
  of(me: string | undefined): Session | undefined {
    const hostId = this.opts.local()
    if (!me || !hostId) return undefined
    const root = this.roots.get(me)
    if (root === undefined && (this.failed.get(me) ?? -Infinity) + RETRY_MS <= this.now())
      this.ask(hostId, me).catch(() => {})
    return root ? { hostId, sessionId: root } : undefined
  }

  /** 주소나 페이지 내용은 담지 않는다. 자세한 답은 에이전트가 wait로 듣는다. */
  async tell(s: Resumed): Promise<void> {
    try {
      const to = await this.target(s)
      if (!to) return this.opts.log(`브라우저 공간 ${s.id}: 알릴 채팅이 없다`)
      const what = s.why === 'handoff' ? '을 다 쓰고 돌려줬습니다' : '의 요청에 답했습니다'
      await this.opts.send(
        to.hostId,
        to.sessionId,
        `[pitter] 사용자가 브라우저 공간 "${flat(s.name)}"(${s.id})${what}. pitter browser wait ${s.id}로 결과를 듣고 하던 일을 이어서 합니다.`,
        randomUUID(),
      )
    } catch (e) {
      this.note(e)
    }
  }

  /** 세션을 알면 그 채팅에만 알린다. 모르는 세션일 때만 티켓 담당을 찾는다. */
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

  /** 주소나 본문이 섞일 수 있는 원문은 남기지 않는다. */
  private note(e: unknown): void {
    const code = e instanceof OrcaRpcError ? ` ${e.method} ${e.code}` : ''
    this.opts.log(`브라우저 공간의 세션에 닿지 못했다: ${e instanceof Error ? e.constructor.name : typeof e}${code}`)
  }
}
