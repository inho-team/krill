import type {
  AgentAnswer,
  AgentCommands,
  AgentItem,
  AgentModel,
  AgentQueue,
  AnswerOutcome,
  ClientMessage,
  HostSummary,
  PendingAsk,
  PermissionMode,
  QueueAction,
  ServerMessage,
} from '@pitter/protocol'
import type { StartOptions } from './delegate'
import type { SessionRef } from './views'

/** 대화 하나. items는 온 순서다. */
export type Talk = {
  items: AgentItem[]
  working: boolean
  queue?: AgentQueue
  /** loading이어도 앞서 받은 items는 남아 있다. */
  phase: 'loading' | 'live' | 'ended'
  /** ended인 까닭. 정상으로 끝났으면 end다. */
  reason?: string
}

/** permissionMode는 컴퓨터가 준 값 그대로라 고를 수 없는 값일 수 있다. permissionModes가 비면 고를 수 없다. */
export type TalkOptions = {
  models: AgentModel[]
  current: { model?: string; effort?: string; permissionMode?: string }
  permissionModes: PermissionMode[]
}

/** 서버가 거절했거나(code) 됐는지 모르는(unknown) 요청. */
export class LiveError extends Error {
  constructor(
    /** 서버의 오류 코드. offline이면 보내지 않았다. */
    readonly code: string,
    message: string = code,
  ) {
    super(message)
  }
}

type Bare<M> = M extends { v: 1 } ? Omit<M, 'v' | 'reqId'> : never
type Follower = { closed(): void; receive(m: ServerMessage): void }
type Entry = {
  ref: SessionRef
  users: number
  items: Map<string, AgentItem>
  talk: Talk
  attaching?: string
  tries: number
  timer?: ReturnType<typeof setTimeout>
}
type Waiting = { done(m: ServerMessage): void; fail(e: LiveError): void; timer: ReturnType<typeof setTimeout> }

const REATTACH_MS = [1000, 2000, 5000, 10_000]
/** 이만큼 답이 없으면 됐는지 모르는 것으로 본다. 새 채팅은 에이전트가 뜰 때까지 걸린다. */
const ANSWER_MS = 30_000
const CREATE_MS = 120_000
const EMPTY_TALK: Talk = { items: [], working: false, phase: 'loading' }

/** 화면은 답할 일처럼 더 많은 것을 담은 값을 넘기기도 한다. 서버가 거절하지 않게 주소만 보낸다. */
const only = ({ hostId, sessionId }: SessionRef): SessionRef => ({ hostId, sessionId })

export const refKey = (r: SessionRef) => `${r.hostId}\u0000${r.sessionId}`

/**
 * 연결 하나 위의 대화 구독과 요청. 화면은 subscribe로 바뀜을 듣고 talk·asks를 읽는다.
 * 끊기면 답을 기다리던 요청은 '모름'으로 끝낸다. 자동으로 다시 보내지 않는다.
 */
export class Live {
  /** 마지막으로 받은 컴퓨터 목록. 끊기면 비운다. */
  hosts: HostSummary[] = []
  /** 답을 기다리는 질문과 승인. 서버가 이 기능을 모르면 undefined로 남는다. */
  asks: PendingAsk[] | undefined
  private readonly entries = new Map<string, Entry>()
  private readonly waiting = new Map<string, Waiting>()
  private readonly listeners = new Set<() => void>()
  private readonly connected = new Set<string>()
  private readonly followers = new Set<Follower>()
  /** 연결이 열려 있을 때만 있다. */
  private channel: ((m: ClientMessage) => boolean) | undefined
  private serial = 0

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** 터미널처럼 받은 메시지를 스스로 다루는 화면을 잇는다. */
  join(f: Follower): () => void {
    this.followers.add(f)
    return () => void this.followers.delete(f)
  }

  /** 답을 기다리지 않는 메시지를 보낸다. 끊겨 있으면 보내지 않고 false다. */
  post(m: ClientMessage): boolean {
    return this.channel?.(m) ?? false
  }

  /** 지금 메시지를 보낼 수 있다. */
  get online(): boolean {
    return this.channel !== undefined
  }

  nextId(): string {
    return `m${++this.serial}`
  }

  talk(ref: SessionRef): Talk {
    return this.entries.get(refKey(ref))?.talk ?? EMPTY_TALK
  }

  opened(post: (m: ClientMessage) => boolean): void {
    this.channel = post
    this.connected.clear()
    post({ v: 1, type: 'asks.watch', on: true })
  }

  closed(): void {
    this.channel = undefined
    this.hosts = []
    for (const [id, w] of this.waiting) {
      this.waiting.delete(id)
      clearTimeout(w.timer)
      w.fail(new LiveError('outcome_unknown'))
    }
    for (const e of this.entries.values()) this.detached(e)
    for (const f of this.followers) f.closed()
    this.changed()
  }

  /** 등록이 풀렸다. 받은 것을 모두 버린다. */
  clear(): void {
    this.closed()
    for (const e of this.entries.values()) {
      e.items.clear()
      e.talk = EMPTY_TALK
    }
    this.asks = undefined
    this.changed()
  }

  /** 대화를 구독한다. 같은 대화를 보는 화면이 모두 닫히면 끊는다. */
  open(ref: SessionRef): () => void {
    const k = refKey(ref)
    let e = this.entries.get(k)
    if (!e) {
      e = { ref: only(ref), users: 0, items: new Map(), talk: EMPTY_TALK, tries: 0 }
      this.entries.set(k, e)
      this.attach(e)
    }
    const entry = e
    entry.users++
    let left = false
    return () => {
      if (left) return
      left = true
      if (--entry.users > 0) return
      clearTimeout(entry.timer)
      this.entries.delete(k)
      this.post({ v: 1, type: 'agent.detach', ...entry.ref })
    }
  }

  receive(m: ServerMessage): void {
    if (m.type === 'hosts.changed') this.hosts = m.hosts
    for (const f of this.followers) f.receive(m)
    switch (m.type) {
      case 'hosts.changed':
        for (const h of m.hosts) {
          if (h.state !== 'connected') this.connected.delete(h.id)
          else if (!this.connected.has(h.id)) {
            this.connected.add(h.id)
            for (const e of this.entries.values()) if (e.ref.hostId === h.id && !e.attaching) this.attach(e)
          }
        }
        return
      case 'asks.changed':
        this.asks = m.asks
        return this.changed()
      case 'agent.done':
      case 'agent.created':
      case 'agent.optionsResult':
      case 'agent.commandsResult':
      case 'agent.skillsResult':
      case 'terminal.opened':
      case 'terminal.closed':
        return this.settle(m.reqId, (w) => w.done(m))
      case 'error': {
        if (!m.reqId) return
        const e = [...this.entries.values()].find((x) => x.attaching === m.reqId)
        if (e) return this.ended(e, m.message)
        return this.settle(m.reqId, (w) => w.fail(new LiveError(m.code, m.message)))
      }
      case 'agent.snapshot':
      case 'agent.items':
      case 'agent.ended': {
        const e = this.entries.get(refKey(m))
        if (!e) return
        if (m.type === 'agent.ended') return this.ended(e, m.reason)
        if (m.type === 'agent.snapshot') {
          e.attaching = undefined
          e.tries = 0
          clearTimeout(e.timer)
          e.items = new Map(m.items.map((i) => [i.id, i]))
          e.talk = {
            items: [...e.items.values()],
            working: m.working,
            phase: 'live',
            ...(m.queue ? { queue: m.queue } : {}),
          }
          return this.changed()
        }
        for (const i of m.items) if ((e.items.get(i.id)?.revision ?? -1) <= i.revision) e.items.set(i.id, i)
        for (const id of m.removed) e.items.delete(id)
        e.talk = {
          ...e.talk,
          items: [...e.items.values()],
          working: m.working ?? e.talk.working,
          ...(m.queue ? { queue: m.queue } : {}),
        }
        return this.changed()
      }
      default:
        return
    }
  }

  /** 글과 맡겨 둔 파일을 보낸다. 컴퓨터가 받은 뒤에 끝난다. */
  async say(ref: SessionRef, text: string, files: string[] = []): Promise<void> {
    await this.request({ type: 'agent.send', ...only(ref), text, ...(files.length ? { files } : {}) })
  }

  stop(ref: SessionRef): boolean {
    return this.post({ v: 1, type: 'agent.stop', ...only(ref) })
  }

  approve(ref: SessionRef, item: AgentItem, optionId: string): Promise<AnswerOutcome> {
    return outcome(
      this.request({ type: 'agent.approve', ...only(ref), itemId: item.id, revision: item.revision, optionId }),
    )
  }

  answer(ref: SessionRef, item: AgentItem, answers: AgentAnswer[]): Promise<AnswerOutcome> {
    return outcome(
      this.request({ type: 'agent.answer', ...only(ref), itemId: item.id, revision: item.revision, answers }),
    )
  }

  async queue(ref: SessionRef, action: QueueAction): Promise<void> {
    await this.request({ type: 'agent.queue', ...only(ref), action })
  }

  /** 이 대화에서 /로 쓸 수 있는 명령과 스킬. */
  async commands(ref: SessionRef): Promise<AgentCommands> {
    const m = await this.request({ type: 'agent.commands', ...only(ref) })
    if (m.type !== 'agent.commandsResult') throw new LiveError('outcome_unknown')
    return m.catalog
  }

  /** 새 채팅을 열 워크트리에서 쓸 수 있는 스킬. */
  async skills(a: { hostId: string; worktreeId: string; agent: 'claude' | 'codex' }): Promise<AgentCommands> {
    const m = await this.request({ type: 'agent.skills', ...a })
    if (m.type !== 'agent.skillsResult') throw new LiveError('outcome_unknown')
    return m.catalog
  }

  /** 이 대화에서 고를 수 있는 모델과 권한. agent를 알아야 컴퓨터가 권한 목록을 준다. */
  async options(ref: SessionRef, agent?: string): Promise<TalkOptions> {
    const m = await this.request({ type: 'agent.options', ...only(ref), ...(agent ? { agent } : {}) })
    if (m.type !== 'agent.optionsResult') throw new LiveError('outcome_unknown')
    return { models: m.models, current: m.current, permissionModes: m.permissionModes }
  }

  /** 컴퓨터가 받아들인 뒤에 끝난다. */
  async setOption(ref: SessionRef, key: 'model' | 'effort' | 'permissionMode', value: string): Promise<void> {
    await this.request({ type: 'agent.setOption', ...only(ref), key, value })
  }

  /** 새 채팅에서 고를 수 있는 모델과 권한. */
  async startOptions(a: { hostId: string; worktreeId: string; agent: string }): Promise<StartOptions> {
    const m = await this.request({ type: 'agent.options', ...a })
    if (m.type !== 'agent.optionsResult') throw new LiveError('outcome_unknown')
    return { models: m.models, permissionModes: m.permissionModes }
  }

  /** 새 채팅을 첫 말과 함께 연다. files는 미리 맡긴 파일의 id다. */
  async create(a: {
    hostId: string
    worktreeId: string
    agent: string
    text: string
    model?: string
    effort?: string
    permissionMode?: PermissionMode
    memberId?: string
    files?: string[]
  }): Promise<SessionRef> {
    return created(await this.request({ type: 'agent.create', ...a }, CREATE_MS))
  }

  async startAssistant(hostId: string, text: string, files: string[] = []): Promise<SessionRef> {
    return created(
      await this.request({ type: 'agent.assistant', hostId, text, ...(files.length ? { files } : {}) }, CREATE_MS),
    )
  }

  /** 워크트리에 새 터미널을 연다. */
  async openTerminal(hostId: string, worktreeId: string): Promise<string> {
    const m = await this.request({ type: 'terminal.open', hostId, worktreeId })
    if (m.type !== 'terminal.opened') throw new LiveError('outcome_unknown')
    return m.terminalId
  }

  /** 터미널을 끝낸다. 안에서 돌던 것도 멈춘다. */
  async closeTerminal(hostId: string, terminalId: string): Promise<void> {
    await this.request({ type: 'terminal.close', hostId, terminalId })
  }

  private request(m: Bare<ClientMessage>, ms = ANSWER_MS): Promise<ServerMessage> {
    const reqId = this.nextId()
    return new Promise((done, fail) => {
      const timer = setTimeout(() => {
        this.waiting.delete(reqId)
        fail(new LiveError('outcome_unknown'))
      }, ms)
      this.waiting.set(reqId, { done, fail, timer })
      if (this.post({ v: 1, reqId, ...m } as ClientMessage)) return
      // 보내지 않은 것은 확실하다.
      this.settle(reqId, (w) => w.fail(new LiveError('offline')))
    })
  }

  private settle(reqId: string, end: (w: Waiting) => void): void {
    const w = this.waiting.get(reqId)
    if (!w) return
    this.waiting.delete(reqId)
    clearTimeout(w.timer)
    end(w)
  }

  private attach(e: Entry): void {
    clearTimeout(e.timer)
    if (!this.channel || !this.connected.has(e.ref.hostId)) return
    e.attaching = this.nextId()
    this.post({ v: 1, type: 'agent.attach', reqId: e.attaching, ...e.ref })
  }

  /** 받은 말은 남기고 상태만 모르는 것으로 돌린다. */
  private detached(e: Entry): void {
    clearTimeout(e.timer)
    e.attaching = undefined
    e.talk = { ...e.talk, phase: 'loading' }
  }

  private ended(e: Entry, reason: string): void {
    this.detached(e)
    e.talk = { ...e.talk, working: false, phase: 'ended', reason }
    if (reason !== 'end') {
      const wait = REATTACH_MS[Math.min(e.tries++, REATTACH_MS.length - 1)]
      e.timer = setTimeout(() => this.attach(e), wait)
    }
    this.changed()
  }

  private changed(): void {
    for (const fn of this.listeners) fn()
  }
}

function created(m: ServerMessage): SessionRef {
  if (m.type !== 'agent.created') throw new LiveError('outcome_unknown')
  return { hostId: m.hostId, sessionId: m.sessionId }
}

function outcome(p: Promise<unknown>): Promise<AnswerOutcome> {
  return p.then(
    () => 'sent' as const,
    (e: unknown) => {
      const code = e instanceof LiveError ? e.code : undefined
      if (code === 'outcome_unknown') return 'unknown'
      if (code === 'request_gone') return 'gone'
      if (code === 'answer_unsupported') return 'unsupported'
      return 'failed'
    },
  )
}
