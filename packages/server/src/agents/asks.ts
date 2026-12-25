import { isPendingAsk, type AgentItem, type AgentSummary, type PendingAsk } from '@pitter/protocol'
import type { AgentRelay } from './agent-relay.js'
import type { AgentStatusWatcher } from './agent-status.js'
import type { Viewer } from '../terminals/terminal-relay.js'

const RETRY_MS = 3000

type Watched = { viewer: Viewer; hostId: string; sessionId: string; items: Map<string, AgentItem> }

/**
 * 답이 필요한 세션의 질문과 승인만 모아 보낸다. 세션 요약에는 상태만 있어서 폰이 채팅마다 붙어야 알 수 있었다.
 * 보는 화면이 있는 동안에만 답이 필요한 세션을 구독한다.
 */
export class AskWatcher {
  private readonly listeners = new Set<(asks: PendingAsk[]) => void>()
  private readonly sessions = new Map<string, Watched>()
  private last = '[]'
  private retry: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly opts: {
      watcher: Pick<AgentStatusWatcher, 'on' | 'off' | 'hosts' | 'list'>
      relay: Pick<AgentRelay, 'attach' | 'detach'>
      log: (line: string) => void
    },
  ) {}

  /** 지금 목록을 바로 주고, 바뀔 때마다 다시 준다. 돌려준 함수를 부르면 그만 본다. */
  watch(listener: (asks: PendingAsk[]) => void): () => void {
    this.listeners.add(listener)
    listener(this.list())
    if (this.listeners.size === 1) {
      this.opts.watcher.on('agents', this.sync)
      this.sync()
    }
    return () => {
      if (!this.listeners.delete(listener) || this.listeners.size) return
      this.opts.watcher.off('agents', this.sync)
      clearTimeout(this.retry)
      for (const k of this.sessions.keys()) this.drop(k)
      this.last = '[]'
    }
  }

  private list(): PendingAsk[] {
    return [...this.sessions.values()].flatMap(({ hostId, sessionId, items }) =>
      [...items.values()].map((item) => ({ hostId, sessionId, item })),
    )
  }

  private readonly sync = () => {
    const need = new Map<string, AgentSummary>()
    for (const h of this.opts.watcher.hosts())
      for (const s of this.opts.watcher.list(h))
        // 터미널 에이전트의 질문은 터미널 화면에만 있다.
        if (s.status === 'attention' && s.terminalId === undefined) need.set(`${h}\u0000${s.sessionId}`, s)
    for (const k of this.sessions.keys()) if (!need.has(k)) this.drop(k)
    for (const [k, s] of need) if (!this.sessions.has(k)) this.follow(k, s)
    this.publish()
  }

  private follow(k: string, { hostId, sessionId }: AgentSummary): void {
    const items = new Map<string, AgentItem>()
    const mine = () => this.sessions.get(k)?.viewer === viewer
    const put = (list: AgentItem[]) => {
      for (const i of list) {
        if (isPendingAsk(i)) items.set(i.id, i)
        else items.delete(i.id)
      }
    }
    const lost = () => {
      if (!mine()) return
      this.sessions.delete(k)
      this.publish()
      clearTimeout(this.retry)
      this.retry = setTimeout(this.sync, RETRY_MS)
      this.retry.unref()
    }
    const viewer: Viewer = {
      bufferedAmount: () => 0,
      send: (m) => {
        if (!mine()) return
        if (m.type === 'agent.ended') return lost()
        if (m.type === 'agent.snapshot') {
          items.clear()
          put(m.items)
        } else if (m.type === 'agent.items') {
          put(m.items)
          for (const id of m.removed) items.delete(id)
        } else return
        this.publish()
      },
    }
    this.sessions.set(k, { viewer, hostId, sessionId, items })
    this.opts.relay.attach(viewer, hostId, sessionId).catch((e: unknown) => {
      this.opts.log(`답할 일을 읽지 못했다: ${e instanceof Error ? e.message : String(e)}`)
      lost()
    })
  }

  private drop(k: string): void {
    const s = this.sessions.get(k)
    if (!s) return
    this.sessions.delete(k)
    this.opts.relay.detach(s.viewer, s.hostId, s.sessionId)
  }

  private publish(): void {
    const asks = this.list()
    const text = JSON.stringify(asks)
    if (text === this.last) return
    this.last = text
    for (const l of this.listeners) l(asks)
  }
}
