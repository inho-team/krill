import { EventEmitter } from 'node:events'
import type { OrcaConnection } from '@krill/orca-client'
import type { AgentSummary, HostSummary } from '@krill/protocol'
import type { OrcaDeps } from './orca-deps.js'

type Sub = {
  gen: number
  close?: () => void
  timer?: ReturnType<typeof setTimeout>
  sessions: Map<string, AgentSummary>
  available: string[]
  /** 지금 구독에서 첫 목록을 받았다. */
  ready: boolean
}

export type AgentStatusOptions = {
  deps: Pick<OrcaDeps, 'subscribeAgentStatus' | 'listAgents'>
  connection: (hostId: string) => OrcaConnection
  log: (line: string) => void
  /** 그 기기의 터미널에서 도는 에이전트. */
  terminals?: (hostId: string) => AgentSummary[]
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
    return [...chats, ...this.terminals(hostId)].sort((a, b) => b.updatedAt - a.updatedAt)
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
    const sub: Sub = { gen: 0, sessions: new Map(), available: [], ready: false }
    this.subs.set(hostId, sub)
    this.open(hostId, sub)
  }

  private open(hostId: string, sub: Sub): void {
    const gen = ++sub.gen
    const live = () => this.subs.get(hostId) === sub && sub.gen === gen
    const conn = this.opts.connection(hostId)
    void this.opts.deps
      .listAgents(conn)
      .then((agents) => {
        if (!live()) return
        sub.available = agents
        this.publish(hostId)
      })
      .catch((e) => this.opts.log(`에이전트 목록 실패: ${hostId.slice(0, 8)}: ${(e as Error).message}`))
    const retry = () => {
      if (!live()) return
      sub.close = undefined
      sub.ready = false
      sub.timer = setTimeout(() => live() && this.open(hostId, sub), this.retryMs)
      sub.timer.unref?.()
    }
    this.opts.deps
      .subscribeAgentStatus(conn, hostId, {
        onSnapshot: (sessions) => {
          if (!live()) return
          sub.sessions = new Map(sessions.map((s) => [s.sessionId, s]))
          sub.ready = true
          this.publish(hostId)
        },
        onStatus: (s) => {
          if (!live()) return
          sub.sessions.set(s.sessionId, s)
          this.publish(hostId)
        },
        onRemoved: (ids) => {
          if (!live()) return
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
    sub.close?.()
    this.subs.delete(hostId)
    this.publish(hostId)
  }
}

const signature = (list: AgentSummary[]) => (list.length ? JSON.stringify(list) : undefined)
