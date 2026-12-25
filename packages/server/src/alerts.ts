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
  /** 맥 OS 알림(Electron main). 없으면 폰만. */
  desktop?: (a: DesktopAlert) => void
  lang(): 'en' | 'ko'
  now(): number
  /** 세션을 부를 이름(묶인 팀원 이름, 없으면 세션 제목). */
  sessionName(s: AgentSummary): string
  /** 세션을 맡은 Bot의 이름. 없으면 undefined다. */
  botName?(ref: { hostId: string; sessionId: string }): string | undefined
  log?: (line: string) => void
}

const REPEAT_MS = 60_000
/** 벨은 orca처럼 짧게만 묶는다. */
const BELL_MS = 5_000
const ENGINE = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', gemini: 'Gemini' } as const

/**
 * 에이전트 상태·워크플로우·사용량 변화를 보고 알림을 만든다.
 * 각 흐름의 첫 값은 기준선이라 켜자마자 옛 상태로 알림을 쏟지 않는다.
 */
export class Alerter extends EventEmitter {
  private readonly sessions = new Map<string, Map<string, AgentStatus>>()
  private runs: Map<string, { need?: string; steps: Record<string, string> }> | undefined
  private readonly over80 = new Set<string>()
  private readonly sent = new Map<string, number>()
  private notices = 0
  /** 공간마다 이미 알린 요청. */
  private asks = new Map<string, string>()
  /** 이미 알린 앱 조작 부탁. */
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
    // 목록에서 잠깐 빠진 세션은 지우지 않는다(돌아왔을 때 같은 상태면 알리지 않는다).
    for (const s of list) {
      // 연결이 끊긴 동안에는 마지막으로 확인한 상태를 유지한다.
      if (s.status === 'unknown') continue
      const prev = known.get(s.sessionId)
      known.set(s.sessionId, s.status)
      const tag = `session-${hostId}-${s.sessionId}`
      // 처음 보는 세션은 기준선(목록이 스냅샷보다 먼저 와 비어 있을 수 있다).
      if (prev === undefined) continue
      if (s.status === 'attention' && prev !== 'attention')
        this.fire({ kind: 'needsYou', name: this.o.sessionName(s), ...this.who(hostId, s.sessionId), tag })
      // 터미널 에이전트는 켤 때나 멈췄을 때도 쉬는 상태가 된다.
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

  /** 답이 필요해진 공간을 요청마다 한 번 알린다. 기다리던 요청은 재시작을 넘기지 않으므로 기준선이 없다. */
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

  /** 앱 조작 부탁을 카드마다 한 번 알린다. 이유는 에이전트가 쓴 글이라 넣지 않는다. */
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

  /** 보지 않는 터미널의 벨. 여러 화면이 같은 벨을 알려도 한 번만 울린다. */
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

  /** (기기, 엔진, 창)이 80% 이상이 될 때 한 번. 내려가면 다시 알릴 수 있다. */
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
    this.o.push.send(a).catch((e: unknown) => this.o.log?.(`푸시 보내기 실패: ${String(e)}`))
    this.o.desktop?.({ ...alertText(this.o.lang(), a), tag: a.tag })
    // 화면(원격 데스크톱)도 받아 그 화면 언어로 띄운다.
    this.emit('alert', a)
  }
}
