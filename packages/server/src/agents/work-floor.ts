import { isPendingAsk, latestTurn, type AgentItem, type AgentSummary, type WorkCard } from '@pitter/protocol'
import type { Viewer } from '../terminals/terminal-relay.js'
import type { AgentRelay } from './agent-relay.js'
import type { AgentStatusWatcher } from './agent-status.js'

/** 자세히 읽는 채팅 수. 넘는 세션은 상태만 보인다. */
export const WORK_FOLLOWED = 12
/** 끝난 카드와 연결이 끊긴 카드를 남기는 시간. */
export const WORK_KEPT_MS = 10 * 60_000
const EVERY_MS = 500
const RETRY_MS = 3000
const FILES_MAX = 4
const TEXT_MAX = 160

type Detail = Pick<WorkCard, 'startedAt' | 'tool' | 'ask' | 'files' | 'fileCount' | 'failed'>
type Seen = {
  hostId: string
  sessionId: string
  terminal: boolean
  state: WorkCard['state']
  updatedAt: number
  detail: Detail
  /** done이나 unknown이 된 시각. */
  since?: number
}
type Followed = { viewer: Viewer; seen: Seen; items: Map<string, AgentItem>; startedAt?: number; dirty: boolean }

const keyOf = (s: { hostId: string; sessionId: string }) => `${s.hostId}\u0000${s.sessionId}`
const busy = (s: Seen) => s.state === 'working' || s.state === 'attention'

function line(text: string): string {
  const first = text.trim().split('\n', 1)[0]!
  return first.length > TEXT_MAX ? `${first.slice(0, TEXT_MAX - 1)}…` : first
}

function askOf(items: AgentItem[]): string | undefined {
  const item = items.find(isPendingAsk)
  const text = item?.approval
    ? item.approval.detail?.replace(/\r?\n\s*/g, ' ') || item.approval.title
    : item?.ask?.questions[0]?.text
  return text ? line(text) : undefined
}

function detailOf({ items: map, startedAt }: Followed): Detail {
  const items = [...map.values()]
  const { files, tool } = latestTurn(items)
  const ask = askOf(items)
  return {
    ...(startedAt ? { startedAt } : {}),
    ...(tool ? { tool: { name: tool.name, target: line(tool.input) } } : {}),
    ...(ask ? { ask } : {}),
    files: files.slice(0, FILES_MAX).map(({ path, added, removed, deleted }) => ({
      path,
      added,
      removed,
      ...(deleted ? { deleted } : {}),
    })),
    fileCount: files.length,
  }
}

/**
 * 지금 일하는 세션을 카드로 모은다. 상태는 늘 따라가지만, 도구와 고친 파일은 보는 화면이 있을 때만 채팅을 구독해 읽는다.
 * 카드는 처음 보인 순서를 지킨다.
 */
export class WorkFloor {
  private readonly listeners = new Set<(cards: WorkCard[]) => void>()
  private readonly seen = new Map<string, Seen>()
  private readonly followed = new Map<string, Followed>()
  private last = ''
  private sentAt = -Infinity
  private sending: ReturnType<typeof setTimeout> | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private expiry: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly opts: {
      watcher: Pick<AgentStatusWatcher, 'on' | 'hosts' | 'list' | 'ready'>
      relay: Pick<AgentRelay, 'attach' | 'detach'>
      /** Pitter로 맡긴 일의 제목. */
      task: (hostId: string, sessionId: string) => string | undefined
      log: (line: string) => void
    },
  ) {
    opts.watcher.on('agents', () => this.sync())
  }

  /** 지금 목록을 바로 주고, 바뀔 때마다 다시 준다. 돌려준 함수를 부르면 그만 본다. */
  watch(listener: (cards: WorkCard[]) => void): () => void {
    this.listeners.add(listener)
    this.sync()
    const cards = this.cards()
    if (this.listeners.size === 1) this.last = JSON.stringify(cards)
    listener(cards)
    return () => {
      if (!this.listeners.delete(listener) || this.listeners.size) return
      for (const t of [this.sending, this.retry, this.expiry]) clearTimeout(t)
      this.sending = undefined
      this.last = ''
      for (const k of this.followed.keys()) this.unfollow(k)
    }
  }

  private sync(): void {
    const live = new Set<string>()
    for (const h of this.opts.watcher.hosts())
      for (const s of this.opts.watcher.list(h)) {
        if (s.hidden) continue
        live.add(keyOf(s))
        this.note(s)
      }
    for (const [k, s] of this.seen) {
      if (live.has(k)) continue
      // 아직 목록을 받지 못한 기기의 세션은 사라진 것이 아니라 모르는 것이다.
      if (this.opts.watcher.ready(s.hostId)) this.seen.delete(k)
      else this.settle(s, 'unknown')
    }
    this.expire()
    if (!this.listeners.size) return
    this.choose()
    this.schedule()
  }

  private note(s: AgentSummary): void {
    const k = keyOf(s)
    const old = this.seen.get(k)
    if (s.status === 'working' || s.status === 'attention') {
      const { hostId, sessionId, updatedAt, status } = s
      // 다시 일을 시작하면 앞 일의 파일을 남기지 않는다.
      const detail = old && old.state !== 'done' ? old.detail : { files: [], fileCount: 0 }
      const next = { hostId, sessionId, updatedAt, state: status, terminal: s.terminalId !== undefined, detail }
      if (old) {
        delete old.since
        Object.assign(old, next)
      } else this.seen.set(k, next)
    } else if (old) this.settle(old, s.status === 'idle' ? 'done' : 'unknown')
  }

  private settle(s: Seen, state: 'done' | 'unknown'): void {
    if (s.state === state || (s.state === 'done' && state === 'unknown')) return
    s.state = state
    s.since = Date.now()
  }

  /** 오래 남은 카드를 지우고, 다음에 지울 때를 맞춘다. */
  private expire(): void {
    clearTimeout(this.expiry)
    let next = Infinity
    for (const [k, { since }] of this.seen) {
      if (since === undefined) continue
      const left = since + WORK_KEPT_MS - Date.now()
      if (left <= 0) this.seen.delete(k)
      else next = Math.min(next, left)
    }
    if (!this.listeners.size || next === Infinity) return
    this.expiry = setTimeout(() => {
      this.expire()
      this.schedule()
    }, next)
    this.expiry.unref()
  }

  /** 읽던 채팅은 일하는 동안 계속 읽는다. 순서가 바뀔 때마다 갈아타면 구독이 되풀이된다. */
  private choose(): void {
    const can = (k: string) => {
      const s = this.seen.get(k)
      return s !== undefined && busy(s) && !s.terminal
    }
    for (const k of this.followed.keys()) if (!can(k)) this.unfollow(k)
    const waiting = [...this.seen]
      .filter(([k]) => can(k) && !this.followed.has(k))
      .sort(
        ([, a], [, b]) =>
          Number(b.state === 'attention') - Number(a.state === 'attention') || b.updatedAt - a.updatedAt,
      )
    for (const [k, s] of waiting.slice(0, WORK_FOLLOWED - this.followed.size)) this.follow(k, s)
  }

  private follow(k: string, seen: Seen): void {
    const { hostId, sessionId } = seen
    const mine = () => this.followed.get(k)?.viewer === viewer
    const lost = () => {
      if (!mine()) return
      this.followed.delete(k)
      seen.detail = { ...seen.detail, failed: true }
      this.schedule()
      clearTimeout(this.retry)
      this.retry = setTimeout(() => this.listeners.size && this.sync(), RETRY_MS)
      this.retry.unref()
    }
    const viewer: Viewer = {
      bufferedAmount: () => 0,
      send: (m) => {
        if (!mine()) return
        if (m.type === 'agent.ended') return lost()
        if (m.type === 'agent.snapshot') f.items.clear()
        else if (m.type !== 'agent.items') return
        for (const i of m.items) f.items.set(i.id, i)
        if (m.type === 'agent.items') for (const id of m.removed) f.items.delete(id)
        if (m.startedAt) f.startedAt = m.startedAt
        else delete f.startedAt
        f.dirty = true
        this.schedule()
      },
    }
    const f: Followed = { viewer, seen, items: new Map(), dirty: false }
    this.followed.set(k, f)
    this.opts.relay.attach(viewer, hostId, sessionId).catch((e: unknown) => {
      this.opts.log(`작업 현장의 채팅을 읽지 못했다: ${e instanceof Error ? e.message : String(e)}`)
      lost()
    })
  }

  private unfollow(k: string): void {
    const f = this.followed.get(k)
    if (!f) return
    this.read(f)
    this.followed.delete(k)
    this.opts.relay.detach(f.viewer, f.seen.hostId, f.seen.sessionId)
  }

  private read(f: Followed): void {
    if (!f.dirty) return
    f.dirty = false
    f.seen.detail = detailOf(f)
  }

  private cards(): WorkCard[] {
    for (const f of this.followed.values()) this.read(f)
    return [...this.seen.values()].map(({ hostId, sessionId, state, since, detail }) => {
      const task = this.opts.task(hostId, sessionId)
      const { tool, ask, ...rest } = detail
      return {
        hostId,
        sessionId,
        state,
        ...rest,
        // 끝난 일에는 지난 도구와 질문을 남기지 않는다.
        ...(tool && state === 'working' ? { tool } : {}),
        ...(ask && state === 'attention' ? { ask } : {}),
        ...(state === 'done' && since !== undefined ? { endedAt: since } : {}),
        ...(task ? { task } : {}),
      }
    })
  }

  /** 바뀐 내용을 모아 EVERY_MS에 한 번까지만 보낸다. */
  private schedule(): void {
    if (this.sending || !this.listeners.size) return
    this.sending = setTimeout(
      () => {
        this.sending = undefined
        this.sentAt = Date.now()
        const cards = this.cards()
        const text = JSON.stringify(cards)
        if (text === this.last) return
        this.last = text
        for (const l of this.listeners) l(cards)
      },
      Math.max(0, this.sentAt + EVERY_MS - Date.now()),
    )
    this.sending.unref()
  }
}
