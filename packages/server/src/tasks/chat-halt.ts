import type { AgentSummary } from '@pitter/protocol'
import type { OpenAgent } from '@pitter/orca-client'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { settled } from '../shared/errors.js'
import type { At } from '../callers/cli-caller.js'
import type { CliMessages } from '../callers/cli-messages.js'

/** 정지를 보낸 뒤 멈춘 것을 확인하는 시간. 적합성 시험에서는 0.1초 안에 멈췄다. */
export const HALT_MS = 10_000
/** 멈추거나 닫힌 것을 다시 묻는 간격. */
const HALT_EVERY_MS = 1000

/** 채팅 하나의 지금 모습. missing: 온전한 목록에 없다. unknown: 물어보지 못했다. */
export type Look = { status: 'working' | 'attention' | 'idle'; updatedAt: number } | 'missing' | 'unknown'
export type Lists = Map<string, Promise<{ agents: OpenAgent[]; truncated: boolean } | undefined>>
type Chat = { hostId: string; sessionId: string }

type Way = {
  hosts: Pick<HostsService, 'connection' | 'capabilities'>
  deps: Pick<OrcaDeps, 'stopAgent' | 'closeAgentSession'>
  messages: Pick<CliMessages, 'failed'>
}

/** 지금 차례에 정지를 보낸다. 멈춘 것은 ChatHalt.untilRest로 확인한다. */
export async function stopChat({ hosts, deps, messages }: Way, to: At, sessionId: string): Promise<void> {
  const conversationStop = hosts.capabilities(to.hostId).includes('agent-session.conversation-stop.v1')
  // 구독하지 않으므로 fence와 차례를 모른다. orca는 모르는 fence를 확인하지 않는다.
  await deps.stopAgent(hosts.connection(to.hostId), sessionId, 0, { conversationStop }).catch((e: unknown) => {
    throw messages.failed(to, settled('agentSession.cancel', e), '정지를 보내지 못했다')
  })
}

/** 채팅을 닫는다. 대화 기록과 워크트리는 남는다. 이미 닫힌 채팅을 닫아도 orca는 오류를 내지 않는다. */
export async function closeChat({ hosts, deps, messages }: Way, to: At, sessionId: string): Promise<void> {
  await deps.closeAgentSession(hosts.connection(to.hostId), sessionId).catch((e: unknown) => {
    throw messages.failed(to, settled('agentSession.close', e), '채팅을 닫지 못했다')
  })
}

/** 채팅의 모습을 보고, 멈추거나 닫힌 것을 확인한다. */
export class ChatHalt {
  constructor(
    private readonly opts: {
      hosts: Pick<HostsService, 'summaries' | 'openAgents' | 'connection'>
      watcher: Pick<AgentStatusWatcher, 'find' | 'ready'>
      deps: Pick<OrcaDeps, 'agentPlaces' | 'waitForAgent' | 'agentLoad'>
      now?: () => number
      sleep?: (ms: number) => Promise<void>
      /** 목록을 읽지 못했을 때. */
      note: (hostId: string, e: unknown) => void
    },
  ) {}

  /** lists: 한 번 살피는 동안 나눠 쓰는 기기별 목록. */
  async look({ hostId, sessionId }: Chat, lists: Lists = new Map()): Promise<Look> {
    const { hosts, watcher } = this.opts
    if (hosts.summaries().find((h) => h.id === hostId)?.state !== 'connected') return 'unknown'
    const live: AgentSummary | undefined = watcher.find(hostId, sessionId)
    if (live && live.status !== 'unknown') return { status: live.status, updatedAt: live.updatedAt }
    if (!lists.has(hostId))
      lists.set(
        hostId,
        hosts.openAgents(hostId).catch((e: unknown) => {
          this.opts.note(hostId, e)
          return undefined
        }),
      )
    const list = await lists.get(hostId)
    const found = list?.agents.find((a) => a.sessionId === sessionId)
    if (found) return { status: found.status, updatedAt: found.updatedAt }
    return !list || list.truncated || !watcher.ready(hostId) ? 'unknown' : 'missing'
  }

  /**
   * 멈출 때까지 기다린다. queued: 멈췄고 requestId의 글이 대기로 남았다. undefined: 시간 안에 확인하지 못했다.
   * 멈춘 채팅은 쉬는 것으로 보이거나, 목록에서 빠지거나, 상태가 남은 채 차례만 끝난다(적합성 시험).
   * requestId: 마지막으로 보낸 글. 사용자가 이어 간 채팅처럼 모르면 비운다.
   */
  async untilRest(chat: Chat, timeoutMs: number, requestId?: string): Promise<'yes' | 'queued' | undefined> {
    return await this.until(timeoutMs, () => this.rests(chat, requestId))
  }

  /** 열린 곳이 없어질 때까지 기다린다. */
  async untilClosed({ hostId, sessionId }: Chat, timeoutMs: number): Promise<boolean> {
    const conn = this.opts.hosts.connection(hostId)
    const gone = async () => (await this.opts.deps.agentPlaces(conn, sessionId)) === 0 || undefined
    return (await this.until(timeoutMs, gone)) ?? false
  }

  /** 값이 나올 때까지 1초마다 묻는다. 한 번은 반드시 묻는다. */
  async until<T>(timeoutMs: number, check: () => Promise<T | undefined>): Promise<T | undefined> {
    const now = this.opts.now ?? Date.now
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
    const end = now() + timeoutMs
    for (;;) {
      const found = await check()
      if (found !== undefined || now() >= end) return found
      await sleep(HALT_EVERY_MS)
    }
  }

  private async rests(chat: Chat, requestId: string | undefined): Promise<'yes' | 'queued' | undefined> {
    const { hosts, deps } = this.opts
    const conn = hosts.connection(chat.hostId)
    const turn = requestId ? await deps.waitForAgent(conn, { requestId, timeoutMs: HALT_EVERY_MS }) : undefined
    if (turn?.status === 'done') return 'yes'
    const look = await this.look(chat)
    if (look === 'unknown') return undefined
    if (look === 'missing') {
      if ((await deps.agentPlaces(conn, chat.sessionId)) !== 0) return undefined
    } else if (look.status === 'attention' && !requestId) {
      // 기다리던 Codex는 멈춰도 목록에 attention으로 남는다. 도는 차례와 답할 것이 모두 없다고 할 때만 멈춘 것이다.
      const load = await deps.agentLoad(conn, chat.sessionId)
      if (load.working !== false || load.asks !== 0) return undefined
    } else if (look.status !== 'idle') return undefined
    return turn?.status === 'timed_out' && turn.stage === 'queued' ? 'queued' : 'yes'
  }
}
