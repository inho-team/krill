import { EventEmitter } from 'node:events'
import type { OpenAgent, OrcaConnection, OrcaTerminal } from '@pitter/orca-client'
import type { AgentSummary, HostSummary } from '@pitter/protocol'
import type { OrcaDeps } from '../orca/orca-deps.js'

type Sub = {
  gen: number
  revision: number
  close?: () => void
  timer?: ReturnType<typeof setTimeout>
  /** 에이전트 목록을 다시 물을 때. */
  listing?: ReturnType<typeof setTimeout>
  polling?: ReturnType<typeof setTimeout>
  panes: AgentSummary[]
  sessions: Map<string, AgentSummary>
  available: string[]
  /** 지금 구독에서 첫 목록을 받았다. */
  ready: boolean
}

export type AgentStatusOptions = {
  deps: Pick<OrcaDeps, 'subscribeAgentStatus' | 'listAgents' | 'listOpenAgents' | 'listTerminals'>
  connection: (hostId: string) => OrcaConnection
  log: (line: string) => void
  /** 그 기기의 터미널에서 도는 에이전트. */
  terminals?: (hostId: string) => AgentSummary[]
  /** 목록에서 뺄 세션(숨긴 저장소). */
  hidden?: (s: AgentSummary) => boolean
  retryMs?: number
}

/**
 * 연결된 기기마다 agentSession.subscribeStatus를 구독해 세션 목록을 든다.
 * 터미널에서 도는 에이전트도 같은 목록에 넣는다. 바뀔 때마다 'agents'(hostId, sessions, available)를 낸다. sessions는 최근에 바뀐 순서.
 */
export class AgentStatusWatcher extends EventEmitter {
  private readonly subs = new Map<string, Sub>()
  /** 기기마다 마지막으로 알린 터미널 에이전트. */
  private readonly shown = new Map<string, string>()
  private readonly retryMs: number

  constructor(private readonly opts: AgentStatusOptions) {
    super()
    this.retryMs = opts.retryMs ?? 5000
  }

  /** 기기 연결 상태에 맞춰 구독을 열고 닫는다. */
  sync(hosts: HostSummary[]): void {
    const connected = new Set(hosts.filter((h) => h.state === 'connected').map((h) => h.id))
    for (const id of connected) if (!this.subs.has(id)) this.start(id)
    for (const id of this.subs.keys()) if (!connected.has(id)) this.stop(id)
  }

  list(hostId: string): AgentSummary[] {
    const chats = this.subs.get(hostId)?.sessions.values() ?? []
    return [...chats, ...(this.subs.get(hostId)?.panes ?? []), ...this.terminals(hostId)]
      .map((s) => (this.opts.hidden?.(s) ? { ...s, hidden: true as const } : s))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  // 구독에서 빠져도 열려 있는 채팅이 있다. 현재 상태를 덮어쓰거나 터미널을 채팅으로 붙이지 않는다.
  async reconcile(hostId: string) {
    const sub = this.subs.get(hostId)
    if (!sub) return
    const { gen, revision } = sub
    try {
      const { agents } = await this.opts.deps.listOpenAgents(this.opts.connection(hostId))
      if (this.subs.get(hostId) !== sub || gen !== sub.gen || revision !== sub.revision) return
      let changed = false
      for (const a of agents) {
        if (a.kind !== 'chat' || !a.sessionId || !a.agent || sub.sessions.has(a.sessionId)) continue
        sub.sessions.set(a.sessionId, {
          hostId,
          sessionId: a.sessionId,
          agent: a.agent,
          worktreeId: a.worktreeId,
          title: (a.title || a.agent).slice(0, 120),
          status: a.status,
          updatedAt: a.updatedAt,
          ...(a.lastMessage ? { lastMessage: a.lastMessage.slice(0, 200) } : {}),
        })
        changed = true
      }
      if (changed) this.publish(hostId)
    } catch {
      this.opts.log('열린 채팅 목록을 다시 확인하지 못했습니다.')
    }
  }

  available(hostId: string): string[] {
    return this.subs.get(hostId)?.available ?? []
  }

  hosts(): string[] {
    return [...new Set([...this.subs.keys(), ...this.shown.keys()])]
  }

  /** 채팅 세션만 찾는다. 터미널 에이전트에는 채팅으로 보낼 수 없다. */
  find(hostId: string, sessionId: string): AgentSummary | undefined {
    return this.subs.get(hostId)?.sessions.get(sessionId)
  }

  /** 지금 구독으로 세션 목록을 받았는가. 연결된 직후에는 orca가 채팅을 아직 되살리는 중일 수 있다. */
  ready(hostId: string): boolean {
    return this.subs.get(hostId)?.ready ?? false
  }

  /** 터미널 에이전트가 바뀌었으면 알린다. */
  refresh(hostId: string): void {
    if (signature(this.terminals(hostId)) !== this.shown.get(hostId)) this.publish(hostId)
  }

  /** 숨긴 저장소가 바뀌었다. 표시를 다시 붙여 알린다. */
  rehide(hostId: string): void {
    if (this.hosts().includes(hostId)) this.publish(hostId)
  }

  private terminals(hostId: string): AgentSummary[] {
    return this.opts.terminals?.(hostId) ?? []
  }

  stopAll(): void {
    for (const id of this.subs.keys()) this.stop(id)
  }

  private publish(hostId: string): void {
    const terminals = signature(this.terminals(hostId))
    if (terminals) this.shown.set(hostId, terminals)
    else this.shown.delete(hostId)
    this.emit('agents', hostId, this.list(hostId), this.available(hostId))
  }

  private start(hostId: string): void {
    const sub: Sub = { gen: 0, revision: 0, panes: [], sessions: new Map(), available: [], ready: false }
    this.subs.set(hostId, sub)
    this.open(hostId, sub)
    void this.pollTerminals(hostId, sub)
  }

  // 채팅 상태 구독에는 Orca 터미널이 없다. 앞 조회가 끝난 뒤에만 다시 읽는다.
  private async pollTerminals(hostId: string, sub: Sub) {
    const live = () => this.subs.get(hostId) === sub
    let next: AgentSummary[]
    try {
      const conn = this.opts.connection(hostId)
      const { agents } = await this.opts.deps.listOpenAgents(conn)
      if (!live()) return
      const panes = agents.filter((a) => a.kind === 'terminal' && a.paneKey)
      next = panes.length ? matchTerminals(hostId, panes, await this.opts.deps.listTerminals(conn)) : []
    } catch {
      next = sub.panes.map((s) => ({ ...s, status: 'unknown' }))
    }
    if (!live()) return
    sub.polling = setTimeout(() => void this.pollTerminals(hostId, sub), 3000)
    sub.polling.unref?.()
    if (signature(next) === signature(sub.panes)) return
    sub.panes = next
    this.publish(hostId)
  }

  private open(hostId: string, sub: Sub): void {
    const gen = ++sub.gen
    const live = () => this.subs.get(hostId) === sub && sub.gen === gen
    const conn = this.opts.connection(hostId)
    // 한 번 실패했다고 새 탭 메뉴가 비어 있으면 안 된다. 받을 때까지 다시 묻는다.
    const listAgents = () => {
      void this.opts.deps
        .listAgents(conn)
        .then((agents) => {
          if (!live()) return
          sub.available = agents
          this.publish(hostId)
        })
        .catch((e) => {
          if (!live()) return
          this.opts.log(`에이전트 목록 실패: ${hostId.slice(0, 8)}: ${(e as Error).message}`)
          sub.listing = setTimeout(() => live() && listAgents(), this.retryMs)
          sub.listing.unref?.()
        })
    }
    clearTimeout(sub.listing)
    listAgents()
    const retry = () => {
      if (!live()) return
      sub.gen++
      sub.close = undefined
      sub.ready = false
      for (const [id, s] of sub.sessions) sub.sessions.set(id, { ...s, status: 'unknown' })
      this.publish(hostId)
      sub.timer = setTimeout(() => this.subs.get(hostId) === sub && this.open(hostId, sub), this.retryMs)
      sub.timer.unref?.()
    }
    this.opts.deps
      .subscribeAgentStatus(conn, hostId, {
        onSnapshot: (sessions) => {
          if (!live()) return
          sub.revision++
          const previous = sub.sessions
          sub.sessions = new Map(sessions.map((s) => [s.sessionId, s]))
          sub.ready = true
          this.publish(hostId)
          if ([...previous.keys()].some((id) => !sub.sessions.has(id))) void this.reconcile(hostId)
        },
        onStatus: (s) => {
          if (!live()) return
          if ((sub.sessions.get(s.sessionId)?.updatedAt ?? -Infinity) > s.updatedAt) return
          sub.sessions.set(s.sessionId, s)
          this.publish(hostId)
        },
        onRemoved: (ids) => {
          if (!live()) return
          sub.revision++
          for (const id of ids) sub.sessions.delete(id)
          this.publish(hostId)
        },
        onEnd: (why) => {
          if (!live()) return
          if (why.error) this.opts.log(`에이전트 상태 구독 끝: ${hostId.slice(0, 8)}: ${why.error}`)
          retry()
        },
      })
      .then((h) => {
        if (live()) sub.close = h.close
        else h.close()
      })
      .catch((e) => {
        this.opts.log(`에이전트 상태 구독 실패: ${hostId.slice(0, 8)}: ${(e as Error).message}`)
        retry()
      })
  }

  private stop(hostId: string): void {
    const sub = this.subs.get(hostId)
    if (!sub) return
    sub.gen++
    if (sub.timer) clearTimeout(sub.timer)
    clearTimeout(sub.listing)
    clearTimeout(sub.polling)
    sub.close?.()
    this.subs.delete(hostId)
    this.publish(hostId)
  }
}

const signature = (list: AgentSummary[]) => (list.length ? JSON.stringify(list) : undefined)

// 대화 ID가 없거나 나중에 생겨도 터미널 핸들은 같다. 제목이나 에이전트 이름으로 추측하지 않는다.
function matchTerminals(hostId: string, panes: OpenAgent[], terminals: OrcaTerminal[]): AgentSummary[] {
  const result: AgentSummary[] = []
  for (const t of terminals) {
    if (!t.live || !t.paneKey) continue
    const matches = panes.filter((a) => a.worktreeId === t.worktreeId && a.paneKey === t.paneKey)
    const a = matches[0]
    if (!a || matches.length !== 1) continue
    result.push({
      hostId,
      sessionId: t.handle,
      terminalId: t.handle,
      worktreeId: t.worktreeId,
      agent: a.agent ?? 'agent',
      title: (a.title || t.paneTitle || a.workspace || t.title || a.agent || 'Terminal').slice(0, 120),
      status: a.status,
      updatedAt: a.updatedAt,
      ...(a.lastMessage ? { lastMessage: a.lastMessage.slice(0, 200) } : {}),
    })
  }
  return result
}
