import {
  imagePath,
  publicQueue,
  QueuedGone,
  type AgentBatch,
  type AgentPage,
  type OrcaConnection,
  type QueueState,
  type TerminalEnd,
} from '@pitter/orca-client'
import type { AgentItem, QueueAction } from '@pitter/protocol'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { Viewer } from '../terminals/terminal-relay.js'

type Entry = {
  hostId: string
  sessionId: string
  viewers: Set<Viewer>
  readers: Set<Viewer>
  suggesting: boolean
  suggestion?: AgentBatch['promptSuggestion']
  stream?: { close(): void }
  opening?: Promise<void>
  ready: boolean
  startedAt?: number | undefined
  older?: AgentPage['older']
  historyImages: Map<string, AgentItem>
  items: Map<string, AgentItem>
  fence: number
  working: boolean
  turnId?: string
  contextPercent?: number
  queue?: QueueState
  gen: number
}

function nextSuggestion(e: Entry, b: AgentBatch) {
  const suggestion = e.suggesting
    ? e.working || e.queue?.cards.length || b.items.some((i) => i.kind === 'user')
      ? null
      : b.promptSuggestion
    : undefined
  if (suggestion !== undefined) e.suggestion = suggestion
  return suggestion
}
export type AgentRelayOptions = {
  deps: Pick<
    OrcaDeps,
    'openAgentStream' | 'holdAgentSession' | 'sendAgentMessage' | 'clearAgentSession' | 'changeQueue'
  >
  connection: (hostId: string) => OrcaConnection
  capabilities: (hostId: string) => readonly string[]
  clientId: string
  log: (line: string) => void
}

const key = (hostId: string, sessionId: string) => `${hostId}\u0000${sessionId}`
const QUEUES = 'agent-session.queued-messages.v2'
const QUEUE_EDITS = 'agent-session.queued-message-edit.v1'
const QUEUE_MOVES = 'agent-session.queued-message-reorder.v1'
const INSTALLS_HOST = 'agent-session.subscribe-installs-host.v1'

function endReason(why: TerminalEnd): string {
  if (why.error) return why.error
  if (why.reason === 'end') return 'end'
  return `closed ${why.code ?? '?'} ${why.reason ?? ''}`.trim()
}

/**
 * Several screens share one agent session subscription. For each itemId, only the item with the highest revision is kept.
 * A screen that joins late gets all current items (agent.snapshot), then the items that change (agent.items).
 * The fence used for writing and the turnId used for stopping are also kept here.
 */
export class AgentRelay {
  private readonly entries = new Map<string, Entry>()
  // Fences of sessions no screen has attached to yet (from the create response). Moved to the entry when the first screen attaches.
  private readonly loose = new Map<string, number>()

  constructor(private readonly opts: AgentRelayOptions) {}
  private suggestionsEnabled = false

  setPromptSuggestions(enabled: boolean) {
    if (this.suggestionsEnabled === enabled) return
    this.suggestionsEnabled = enabled
    for (const entry of this.entries.values()) this.syncStream(entry)
  }

  // Orca takes the choice about suggestions only when a subscription starts. When only the watching subscription is left, suggestions stop.
  private syncStream(e: Entry) {
    const wanted =
      this.suggestionsEnabled &&
      e.readers.size > 0 &&
      this.opts.capabilities(e.hostId).includes('agent-session.prompt-suggestions.v1')
    if (wanted !== e.suggesting) {
      e.suggesting = wanted
      e.suggestion = undefined
      e.gen++
      e.stream?.close()
      e.stream = undefined
      e.opening = undefined
    }
    if (!e.stream && !e.opening) e.opening = this.open(e)
  }

  async attach(viewer: Viewer, hostId: string, sessionId: string, suggestions = false): Promise<void> {
    const k = key(hostId, sessionId)
    let entry = this.entries.get(k)
    if (!entry) {
      entry = {
        hostId,
        sessionId,
        readers: new Set(),
        suggesting: false,
        viewers: new Set(),
        ready: false,
        historyImages: new Map(),
        items: new Map(),
        fence: this.loose.get(k) ?? 0,
        working: false,
        gen: 0,
      }
      this.entries.set(k, entry)
      this.loose.delete(k)
    }
    entry.viewers.add(viewer)
    if (suggestions) entry.readers.add(viewer)
    else entry.readers.delete(viewer)
    this.syncStream(entry)
    if (entry.ready) viewer.send(this.snapshot(entry, viewer))
    await entry.opening
  }

  detach(viewer: Viewer, hostId: string, sessionId: string): void {
    const entry = this.entries.get(key(hostId, sessionId))
    if (!entry) return
    entry.viewers.delete(viewer)
    entry.readers.delete(viewer)
    if (entry.viewers.size === 0) this.drop(entry)
    else this.syncStream(entry)
  }

  detachAll(viewer: Viewer): void {
    for (const e of this.entries.values()) if (e.viewers.has(viewer)) this.detach(viewer, e.hostId, e.sessionId)
  }

  state(hostId: string, sessionId: string): { fence: number; turnId?: string; working: boolean } {
    const e = this.entries.get(key(hostId, sessionId))
    return {
      fence: e?.fence ?? this.loose.get(key(hostId, sessionId)) ?? 0,
      working: e?.working ?? false,
      ...(e?.turnId ? { turnId: e.turnId } : {}),
    }
  }

  /** Paths of images attached to messages in the chats open now. No other path may be read. */
  imagePath(hostId: string, sessionId: string, itemId: string, index: number): string | undefined {
    const e = this.entries.get(key(hostId, sessionId))
    return imagePath(e?.items.get(itemId) ?? e?.historyImages.get(itemId), index)
  }

  async older<T extends { items: AgentItem[] }>(
    viewer: Viewer,
    hostId: string,
    sessionId: string,
    epoch: string,
    read: () => Promise<T>,
  ): Promise<T> {
    const k = key(hostId, sessionId)
    const e = this.entries.get(k)
    if (!e?.viewers.has(viewer) || e.older?.epoch !== epoch)
      throw new Error('This is not a record of the open conversation.')
    const images = e.historyImages
    const page = await read()
    if (this.entries.get(k) !== e || !e.viewers.has(viewer) || images !== e.historyImages)
      throw new Error('The conversation changed while the history was being read.')
    for (const item of page.items) {
      if (item.images && !e.items.has(item.id)) images.set(item.id, item)
    }
    return page
  }

  setFence(hostId: string, sessionId: string, fence: number): void {
    const k = key(hostId, sessionId)
    const e = this.entries.get(k)
    if (e) {
      if (fence > e.fence) e.fence = fence
    } else if (fence > (this.loose.get(k) ?? 0)) this.loose.set(k, fence)
  }

  /** With queue, the device holds the message while the agent is working. Older devices that cannot hold it take it right away. */
  async send(hostId: string, sessionId: string, text: string, images: string[] = [], queue = false): Promise<void> {
    const at = [this.opts.connection(hostId), sessionId, this.state(hostId, sessionId).fence] as const
    // `/clear` is not something said to the agent; orca carries it out.
    const clear = images.length ? null : /^\/clear(?:\s+(\S[\s\S]*))?$/i.exec(text.trim())
    if (clear?.[1]) throw new Error('Text cannot follow /clear. Clear the conversation, then send the text separately.')
    const { fence } = clear
      ? await this.opts.deps.clearAgentSession(...at)
      : queue && this.opts.capabilities(hostId).includes(QUEUES)
        ? await this.opts.deps.sendAgentMessage(...at, text, images, { queue })
        : await this.opts.deps.sendAgentMessage(...at, text, ...(images.length ? [images] : []))
    this.setFence(hostId, sessionId, fence)
  }

  async changeQueue(hostId: string, sessionId: string, action: QueueAction): Promise<void> {
    const e = this.entries.get(key(hostId, sessionId))
    let a = action
    if (a.op === 'edit') {
      const { messageId } = a
      const card = e?.queue?.cards.find((c) => c.id === messageId)
      if (!card) throw new QueuedGone()
      // The screen does not know attachment references. Put them back after the edited text.
      a = { ...a, text: a.text + card.tail }
    }
    await this.opts.deps.changeQueue(this.opts.connection(hostId), sessionId, e?.fence ?? 0, a)
  }

  /** The queue to send to the screen. Edits and reordering the device does not know are reported as unavailable. */
  private queueOf(hostId: string, state: QueueState) {
    const can = this.opts.capabilities(hostId)
    const q = { ...publicQueue(state), ...(can.includes(QUEUE_MOVES) ? { movable: true } : {}) }
    return can.includes(QUEUE_EDITS) ? q : { ...q, messages: q.messages.map((m) => ({ ...m, editable: false })) }
  }

  private snapshot(e: Entry, viewer: Viewer) {
    return {
      v: 1 as const,
      type: 'agent.snapshot' as const,
      hostId: e.hostId,
      sessionId: e.sessionId,
      ...(e.suggestion && e.readers.has(viewer) ? { promptSuggestion: e.suggestion } : {}),
      items: [...e.items.values()],
      ...(e.older ? { older: e.older } : {}),
      working: e.working,
      ...(e.startedAt ? { startedAt: e.startedAt } : {}),
      ...(e.queue ? { queue: this.queueOf(e.hostId, e.queue) } : {}),
    }
  }

  private drop(e: Entry): void {
    e.gen++
    e.stream?.close()
    e.stream = undefined
    if (this.entries.get(key(e.hostId, e.sessionId)) === e) this.entries.delete(key(e.hostId, e.sessionId))
  }

  private async open(e: Entry): Promise<void> {
    const gen = ++e.gen
    const live = () => e.gen === gen && this.entries.get(key(e.hostId, e.sessionId)) === e
    try {
      const conn = this.opts.connection(e.hostId)
      // On older hosts a subscription does not start the session. Start it with hold first.
      if (!this.opts.capabilities(e.hostId).includes(INSTALLS_HOST))
        await this.opts.deps
          .holdAgentSession(conn, e.sessionId, this.opts.clientId)
          .catch((err) => this.opts.log(`agent hold failed: ${(err as Error).message}`))
      if (!live()) return
      const stream = await this.opts.deps.openAgentStream(
        conn,
        e.sessionId,
        {
          onPage: (p) => live() && this.onPage(e, p),
          onBatch: (b) => live() && this.onBatch(e, b),
          onEnd: (why) => {
            if (!live()) return
            const reason = endReason(why)
            for (const v of e.viewers)
              v.send({ v: 1, type: 'agent.ended', hostId: e.hostId, sessionId: e.sessionId, reason })
            e.stream = undefined
            this.entries.delete(key(e.hostId, e.sessionId))
          },
        },
        e.suggesting,
      )
      if (live()) e.stream = stream
      else stream.close()
    } catch (err) {
      if (!live()) return
      const reason = err instanceof Error ? err.message : String(err)
      for (const v of e.viewers) v.send({ v: 1, type: 'agent.ended', hostId: e.hostId, sessionId: e.sessionId, reason })
      this.entries.delete(key(e.hostId, e.sessionId))
    } finally {
      if (live()) e.opening = undefined
    }
  }

  private onPage(e: Entry, p: AgentPage): void {
    e.historyImages = new Map()
    e.older = p.older
    e.items = new Map(p.items.map((i) => [i.id, i]))
    if (p.fence > e.fence) e.fence = p.fence
    e.working = p.working
    e.startedAt = p.working ? p.startedAt : undefined
    if (p.turnId) e.turnId = p.turnId
    if (p.queue) e.queue = p.queue
    e.ready = true
    e.suggestion = undefined
    for (const v of e.viewers) v.send(this.snapshot(e, v))
  }

  private updateTurn(e: Entry, b: AgentBatch) {
    if (b.fence !== undefined && b.fence > e.fence) e.fence = b.fence
    if (b.working !== undefined) e.working = b.working
    if (!e.working || b.cleared || (b.turnId && b.turnId !== e.turnId)) e.startedAt = undefined
    if (e.working && b.startedAt) e.startedAt = b.startedAt
    if (b.turnId) e.turnId = b.turnId
    if (b.contextPercent !== undefined) e.contextPercent = b.contextPercent
    if (b.queue) e.queue = b.queue
  }

  private onBatch(e: Entry, b: AgentBatch): void {
    if (b.cleared) {
      e.historyImages = new Map()
      e.items.clear()
      e.older = undefined
    }
    const changed: AgentItem[] = []
    for (const item of b.items) {
      const old = e.items.get(item.id)
      if (old && old.revision > item.revision) continue
      e.historyImages.delete(item.id)
      e.items.set(item.id, item)
      changed.push(item)
    }
    for (const id of b.removed) {
      e.historyImages.delete(id)
      e.items.delete(id)
    }
    this.updateTurn(e, b)
    if (b.cleared) {
      e.suggestion = undefined
      for (const viewer of e.viewers) viewer.send(this.snapshot(e, viewer))
      return
    }
    const msg = {
      v: 1 as const,
      type: 'agent.items' as const,
      hostId: e.hostId,
      sessionId: e.sessionId,
      items: changed,
      removed: b.removed,
      ...(e.startedAt ? { startedAt: e.startedAt } : {}),
      ...(b.working !== undefined ? { working: b.working } : {}),
      ...(b.contextPercent !== undefined ? { contextPercent: b.contextPercent } : {}),
      ...(b.queue ? { queue: this.queueOf(e.hostId, b.queue) } : {}),
    }
    const suggestion = nextSuggestion(e, b)
    for (const v of e.viewers)
      v.send(suggestion !== undefined && e.readers.has(v) ? { ...msg, promptSuggestion: suggestion } : msg)
  }
}
