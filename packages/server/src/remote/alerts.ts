import {
  alertAllowed,
  alertText,
  type AgentStatus,
  type AgentSummary,
  type Alert,
  type BrowserSpaceView,
  type ComputerAsk,
  type EngineUsage,
  type PitterSettings,
  type WorkflowsSnapshot,
} from '@pitter/protocol'
import { EventEmitter } from 'node:events'

export type DesktopAlert = { title: string; body: string; tag: string }

export type AlerterOptions = {
  settings(): PitterSettings
  push: { send(a: Alert): Promise<void> }
  /** macOS notifications (Electron main). Without it, phones only. */
  desktop?: (a: DesktopAlert) => void
  lang(): 'en' | 'ko'
  now(): number
  /** What to call the session (the tied member's name, or the session title). */
  sessionName(s: AgentSummary): string
  /** Name of the bot that has the session. undefined if none. */
  botName?(ref: { hostId: string; sessionId: string }): string | undefined
  log?: (line: string) => void
}

const REPEAT_MS = 60_000
/** Bells are grouped only briefly, as in orca. */
const BELL_MS = 5_000
const ENGINE = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', gemini: 'Gemini' } as const

/**
 * Watches agent state, workflow and usage changes and makes alerts.
 * The first value of each stream is the baseline, so starting up does not pour out alerts for old states.
 */
export class Alerter extends EventEmitter {
  private readonly sessions = new Map<string, Map<string, AgentStatus>>()
  private runs: Map<string, { need?: string; steps: Record<string, string> }> | undefined
  private readonly over80 = new Set<string>()
  private readonly sent = new Map<string, number>()
  private notices = 0
  /** Requests already announced per space. */
  private asks = new Map<string, string>()
  /** App control requests already announced. */
  private computerAsks = new Set<string>()

  constructor(private readonly o: AlerterOptions) {
    super()
  }

  onAgents(hostId: string, list: AgentSummary[]): void {
    const known = this.sessions.get(hostId)
    if (!known) {
      this.sessions.set(hostId, new Map(list.map((s) => [s.sessionId, s.status])))
      return
    }
    // Sessions briefly missing from the list are not removed (if they return in the same state, no alert).
    for (const s of list) {
      // While disconnected, keep the last confirmed state.
      if (s.status === 'unknown') continue
      const prev = known.get(s.sessionId)
      known.set(s.sessionId, s.status)
      const tag = `session-${hostId}-${s.sessionId}`
      // A session seen for the first time is the baseline (the list may arrive empty before the snapshot).
      if (prev === undefined) continue
      if (s.status === 'attention' && prev !== 'attention')
        this.fire({ kind: 'needsYou', name: this.o.sessionName(s), ...this.who(hostId, s.sessionId), tag })
      // Terminal agents also become idle when starting up or when stopped.
      else if (prev === 'working' && s.status === 'idle' && (s.terminalId === undefined || s.done))
        this.fire({ kind: 'workDone', name: this.o.sessionName(s), ...this.who(hostId, s.sessionId), tag })
    }
  }

  onWorkflows(snap: WorkflowsSnapshot): void {
    const first = this.runs === undefined
    const prev = this.runs ?? new Map()
    const next = new Map<string, { need?: string; steps: Record<string, string> }>()
    for (const r of snap.runs) {
      next.set(r.id, { ...(r.need ? { need: r.need.nodeId } : {}), steps: { ...r.steps } })
      if (first) continue
      const wf = snap.workflows.find((w) => w.id === r.workflowId)
      const was = prev.get(r.id)
      if (r.need && was?.need !== r.need.nodeId)
        this.fire({
          kind: 'inbox',
          name: wf?.name ?? '',
          detail: r.need.prompt,
          run: r.id,
          tag: `run-${r.id}-${r.need.nodeId}`,
        })
      for (const [nodeId, st] of Object.entries(r.steps)) {
        if (st !== 'done' || was?.steps[nodeId] === 'done') continue
        const node = wf?.nodes.find((n) => n.id === nodeId)
        if (node && (node.kind === 'action.git' || node.kind === 'action.pr'))
          this.fire({ kind: 'pushPr', name: wf!.name, detail: node.title, run: r.id, tag: `run-${r.id}-${nodeId}` })
      }
    }
    this.runs = next
  }

  /** Announces a space that needs an answer once per request. Waiting requests do not survive a restart, so there is no baseline. */
  onSpaces(spaces: BrowserSpaceView[]): void {
    const next = new Map<string, string>()
    for (const { id, ask, who } of spaces) {
      if (!ask) continue
      next.set(id, ask.id)
      if (this.asks.get(id) === ask.id) continue
      this.fire({
        kind: 'needsYou',
        ...(who ? { name: who, bot: who } : {}),
        detail: ask.kind === 'handoff' ? ask.reason : ask.site,
        ask: ask.kind,
        space: id,
        tag: `space-${id}-${ask.id}`,
      })
    }
    this.asks = next
  }

  /** Announces an app control request once per card. The reason is text written by the agent, so it is left out. */
  onComputer(asks: ComputerAsk[], nameOf: (chat: ComputerAsk['session']) => string | undefined): void {
    const known = this.computerAsks
    this.computerAsks = new Set(asks.map((a) => a.id))
    for (const { id, kind, session, app, host } of asks) {
      if (known.has(id)) continue
      const name = nameOf(session)
      this.fire({
        kind: 'needsYou',
        ...(name ? { name } : {}),
        ...this.who(session.hostId, session.sessionId),
        detail: `${app.name} · ${host}`,
        ask: kind,
        chat: session,
        tag: `computer-${id}`,
      })
    }
  }

  /** The bell of a terminal nobody is watching. Rings once even if several screens report the same bell. */
  async onBell(id: string, find: () => Promise<{ worktree?: string; title?: string }>): Promise<void> {
    if (!this.o.settings().notify.bell || this.repeated('bell', `bell-${id}`)) return
    const { worktree, title } = await find().catch((): { worktree?: string; title?: string } => ({}))
    this.fire({
      kind: 'bell',
      ...(worktree ? { name: worktree } : {}),
      ...(title && title !== worktree ? { detail: title } : {}),
      tag: `bell-${id}`,
    })
  }

  private repeated(kind: Alert['kind'], tag: string): boolean {
    const last = this.sent.get(`${kind}:${tag}`)
    return last !== undefined && this.o.now() - last < (kind === 'bell' ? BELL_MS : REPEAT_MS)
  }

  onNotice(text: string): void {
    this.fire({ kind: 'phone', detail: text, tag: `notice-${++this.notices}` })
  }

  /** Once when (device, engine, window) reaches 80% or more. After it drops, it can alert again. */
  onUsage(hostId: string, hostName: string, engines: EngineUsage[]): void {
    for (const e of engines)
      for (const w of e.windows) {
        const key = `${hostId}/${e.engine}/${w.kind}`
        if (w.usedPercent < 80) {
          this.over80.delete(key)
          continue
        }
        if (this.over80.has(key)) continue
        this.over80.add(key)
        this.fire({
          kind: 'alert80',
          name: hostName,
          detail: `${ENGINE[e.engine]} ${w.kind} ${Math.round(w.usedPercent)}%`,
          tag: `usage-${key}`,
        })
      }
  }

  private who(hostId: string, sessionId: string): Pick<Alert, 'bot' | 'session'> {
    const session = { hostId, sessionId }
    const bot = this.o.botName?.(session)
    return { ...(bot ? { bot } : {}), session }
  }

  private fire(a: Alert): void {
    const now = this.o.now()
    if (!alertAllowed(this.o.settings(), a.kind, new Date(now))) return
    if (this.repeated(a.kind, a.tag)) return
    this.sent.set(`${a.kind}:${a.tag}`, now)
    if (this.sent.size > 1000) this.sent.delete(this.sent.keys().next().value!)
    this.o.push.send(a).catch((e: unknown) => this.o.log?.(`could not send push: ${String(e)}`))
    this.o.desktop?.({ ...alertText(this.o.lang(), a), tag: a.tag })
    // Screens (remote desktops) get it too and show it in their own language.
    this.emit('alert', a)
  }
}
