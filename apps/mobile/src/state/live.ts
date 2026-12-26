import { serverText } from '../i18n/server-text'
import {
  daemonFailureIn,
  type AgentAnswer,
  type AgentCommands,
  type AgentItem,
  type AgentModel,
  type AgentQueue,
  type AnswerOutcome,
  type ClientMessage,
  type DaemonFailure,
  type HostSummary,
  type PendingAsk,
  type PermissionMode,
  type QueueAction,
  type ServerMessage,
} from '@pitter/protocol'
import type { StartOptions } from './delegate'
import type { SessionRef } from './views'

/** One chat. items are in order of arrival. */
export type Talk = {
  items: AgentItem[]
  working: boolean
  queue?: AgentQueue
  /** Even while loading, items received earlier remain. */
  phase: 'loading' | 'live' | 'ended'
  /** The reason for ended. end if it finished normally. */
  reason?: string
}

/** permissionMode is the computer's value as is, so it may not be one of the choices. If permissionModes is empty, there is no choice. */
export type TalkOptions = {
  models: AgentModel[]
  current: { model?: string; effort?: string; permissionMode?: string }
  permissionModes: PermissionMode[]
}

/** A request the server refused (code) or whose outcome is unknown (unknown). */
export class LiveError extends Error {
  constructor(
    /** The server's error code. With offline, it was not sent. */
    readonly code: string,
    message: string = code,
    /** Set when the Pitter daemon could not do the request. */
    readonly daemon?: DaemonFailure,
  ) {
    super(serverText(message))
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
/** With no reply for this long, the outcome counts as unknown. A new chat takes until the agent is up. */
const ANSWER_MS = 30_000
const CREATE_MS = 120_000
const EMPTY_TALK: Talk = { items: [], working: false, phase: 'loading' }

/** Screens sometimes pass values that hold more, such as something to answer. Send only the address so the server does not refuse. */
const only = ({ hostId, sessionId }: SessionRef): SessionRef => ({ hostId, sessionId })

export const refKey = (r: SessionRef) => `${r.hostId}\u0000${r.sessionId}`

/**
 * Chat subscriptions and requests on one connection. Screens listen for changes with subscribe and read talk and asks.
 * On a disconnect, requests waiting for a reply end as 'unknown'. They are not sent again automatically.
 */
export class Live {
  /** The last computer list received. Emptied on a disconnect. */
  hosts: HostSummary[] = []
  /** Questions and approvals waiting for an answer. Stays undefined if the server does not know this feature. */
  asks: PendingAsk[] | undefined
  private readonly entries = new Map<string, Entry>()
  private readonly waiting = new Map<string, Waiting>()
  private readonly listeners = new Set<() => void>()
  private readonly connected = new Set<string>()
  private readonly followers = new Set<Follower>()
  /** Present only while the connection is open. */
  private channel: ((m: ClientMessage) => boolean) | undefined
  private serial = 0

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** Connects a screen that handles its own messages, such as a terminal. */
  join(f: Follower): () => void {
    this.followers.add(f)
    return () => void this.followers.delete(f)
  }

  /** Sends a message without waiting for a reply. While disconnected, it is not sent and returns false. */
  post(m: ClientMessage): boolean {
    return this.channel?.(m) ?? false
  }

  /** Whether a message can be sent now. */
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

  /** The registration was removed. Drop everything received. */
  clear(): void {
    this.closed()
    for (const e of this.entries.values()) {
      e.items.clear()
      e.talk = EMPTY_TALK
    }
    this.asks = undefined
    this.changed()
  }

  /** Subscribes to a chat. Unsubscribes when all screens viewing it are closed. */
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
        return this.settle(m.reqId, (w) => w.fail(new LiveError(m.code, m.message, daemonFailureIn(m))))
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

  /** Sends text and files already handed over. Finishes after the computer receives it. */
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

  /** Commands and skills usable with / in this chat. */
  async commands(ref: SessionRef): Promise<AgentCommands> {
    const m = await this.request({ type: 'agent.commands', ...only(ref) })
    if (m.type !== 'agent.commandsResult') throw new LiveError('outcome_unknown')
    return m.catalog
  }

  /** Skills usable in the worktree where a new chat will open. */
  async skills(a: { hostId: string; worktreeId: string; agent: 'claude' | 'codex' }): Promise<AgentCommands> {
    const m = await this.request({ type: 'agent.skills', ...a })
    if (m.type !== 'agent.skillsResult') throw new LiveError('outcome_unknown')
    return m.catalog
  }

  /** The models and permissions available in this chat. The computer gives the permission list only if it knows agent. */
  async options(ref: SessionRef, agent?: string): Promise<TalkOptions> {
    const m = await this.request({ type: 'agent.options', ...only(ref), ...(agent ? { agent } : {}) })
    if (m.type !== 'agent.optionsResult') throw new LiveError('outcome_unknown')
    return { models: m.models, current: m.current, permissionModes: m.permissionModes }
  }

  /** Finishes after the computer accepts it. */
  async setOption(ref: SessionRef, key: 'model' | 'effort' | 'permissionMode', value: string): Promise<void> {
    await this.request({ type: 'agent.setOption', ...only(ref), key, value })
  }

  /** The models and permissions available for a new chat. */
  async startOptions(a: { hostId: string; worktreeId: string; agent: string }): Promise<StartOptions> {
    const m = await this.request({ type: 'agent.options', ...a })
    if (m.type !== 'agent.optionsResult') throw new LiveError('outcome_unknown')
    return { models: m.models, permissionModes: m.permissionModes }
  }

  /** Opens a new chat with its first message. files are the ids of files handed over beforehand. */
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

  /** Opens a new terminal in a worktree. */
  async openTerminal(hostId: string, worktreeId: string): Promise<string> {
    const m = await this.request({ type: 'terminal.open', hostId, worktreeId })
    if (m.type !== 'terminal.opened') throw new LiveError('outcome_unknown')
    return m.terminalId
  }

  /** Ends a terminal. Whatever ran inside stops too. */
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
      // It is certain that this was not sent.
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

  /** Keeps the messages received and only sets the state back to unknown. */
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
