import {
  calendarTrigger,
  CHECK_OPTIONS,
  TICKET_STATUSES,
  fillVars,
  nodeGroup,
  ticketKey,
  unrunnable,
  type AgentStatus,
  type Member,
  type TeamsSnapshot,
  type Ticket,
  type TicketPatch,
  type Workflow,
  type WorkflowNode,
  type WorkflowRun,
} from '@pitter/protocol'
import { TeamBadInput } from './teams.js'
import type { WorkflowsService } from './workflows.js'

export type TicketEvent = { kind: 'created' | 'status' | 'assigned'; ticket: Ticket; by?: string }

/** 에이전트 세션 다루기(서버 index가 orca로 잇는다). */
export type AgentPort = {
  /**
   * 팀원에게 글을 보낸다. 묶인 세션이 살아 있으면 그 세션, 아니면 ref 워크트리에 새 세션을 만들어 묶는다.
   * 보낸 세션을 돌려준다.
   */
  dispatch(
    member: Member,
    ref: { hostId: string; worktreeId: string } | null,
    text: string,
  ): Promise<{
    hostId: string
    sessionId: string
  }>
  status(hostId: string, sessionId: string): AgentStatus | undefined
}

export type Allowance = 'ok' | 'full' | 'paused'

/** 영상 렌더. 서버의 VideoService에 잇는다. */
export type VideoPort = {
  /** 렌더 작업을 만들고 id를 준다. 경로가 틀리거나 준비물이 없으면 던진다. */
  start(q: { episode: string; final: boolean }): string
  /** 작업이 끝나거나 signal이 끊길 때까지 기다린다. */
  wait(id: string, signal: AbortSignal): Promise<{ status: 'done' | 'failed' | 'canceled' | 'aborted'; error?: string }>
  cancel(id: string): void
}

export type EngineOptions = {
  workflows: WorkflowsService
  tickets: { find(id: string): Ticket | undefined; patch(id: string, p: TicketPatch, by?: string): unknown }
  teams: { snapshot(): TeamsSnapshot }
  agents: AgentPort
  /** 그 기기에서 이 엔진에 새 일을 맡겨도 되는지. full이면 한도에 닿았고, paused면 새 일을 멈추기로 했다. */
  allowance?: (hostId: string, engine: Member['engine']) => Allowance
  newId: () => string
  now: () => number
  fetch: typeof fetch
  /** 없으면 action.video 노드가 실패한다. */
  video?: VideoPort
  log: (line: string) => void
}

type Active =
  | {
      kind: 'agent'
      memberId: string
      hostId?: string
      sessionId?: string
      saw: boolean
      deadline: number
      waiting: boolean
      /** 같은 팀원이 다른 단계를 하고 있어 아직 보내지 않았다. 차례가 오면 부른다. */
      queued?: () => void
    }
  | { kind: 'wait'; timer: ReturnType<typeof setTimeout> }
  | { kind: 'human' }
  | { kind: 'async' }
  | { kind: 'video'; jobId: string; timer: ReturnType<typeof setTimeout>; stop: AbortController }

type Live = {
  run: WorkflowRun
  /** 시작할 때의 그래프 사본. 도중에 고쳐도 이 실행은 이걸로 끝까지 간다. */
  wf: Workflow
  visits: number
  loops: Map<string, number>
  active: Map<string, Active>
  pending: Set<string>
  lastMember?: string
  done: boolean
  /** complete 중첩 깊이. 가장 바깥에서만 끝났는지 본다. */
  nest: number
}

const MAX_VISITS = 100
/** 워크플로우가 낸 티켓 사건이 다른 워크플로우를 깨우는 사슬의 최대 길이. */
const MAX_CHAIN = 2
const BRANCHING = new Set(['human.check', 'human.ask', 'flow.condition', 'flow.loop'])

class StepError extends Error {}

/**
 * 워크플로우 실행기. 노드를 차례로 돌리고, 에이전트 단계는 세션이 일했다가 쉬면 끝으로 본다.
 * 들어오는 선이 둘 이상인 노드는 이번 실행에서 아직 도는 앞 노드가 있으면 미룬다(합류).
 */
export class WorkflowEngine {
  private readonly lives = new Map<string, Live>()
  private readonly fired = new Set<string>()
  private readonly every = new Map<string, number>()
  /** 실행 id → 사건 사슬 깊이(사람이 시작하면 0). */
  private readonly chains = new Map<string, number>()

  constructor(private readonly o: EngineOptions) {
    o.workflows.on('deleted', (id: string) => {
      for (const l of Array.from(this.lives.values())) if (l.wf.id === id) this.close(l, 'canceled')
    })
  }

  /** 손 실행(Test run). 꺼져 있어도 돈다. */
  start(workflowId: string): string {
    const wf = this.o.workflows.workflow(workflowId)
    const bad = unrunnable(wf)
    if (bad.length > 0)
      throw new TeamBadInput(`아직 실행할 수 없는 노드가 있다: ${bad.map((n) => `${n.id}(${n.kind})`).join(', ')}`)
    const trig =
      wf.nodes.find((n) => n.kind === 'trigger.manual') ?? wf.nodes.find((n) => nodeGroup(n.kind) === 'trigger')
    if (!trig) throw new TeamBadInput('트리거 노드가 없다')
    return this.begin(wf, trig, null, 'Manual run')
  }

  /** 기존 팀원 워크플로를 바꾸지 않고 한 단계짜리 실행을 만든다. */
  startCalendarAgent(job: { id: string; memberId: string; title: string; note: string; ticketId: string }): string {
    const id = 'calendar:' + job.id
    if (this.running(id)) throw new TeamBadInput('이미 실행 중인 예약 작업입니다.')
    if (job.ticketId && !this.o.tickets.find(job.ticketId)) throw new TeamBadInput('연결된 티켓이 삭제되었습니다.')
    const start: WorkflowNode = {
      id: 'start',
      kind: 'trigger.schedule',
      title: job.title,
      sub: '',
      config: {},
      x: 0,
      y: 0,
    }
    const assign: WorkflowNode = {
      ...start,
      id: 'task',
      kind: 'agent.assign',
      config: { who: job.memberId, instructions: [job.title, job.note.trim()].filter(Boolean).join('\n\n') },
    }
    const wf: Workflow = {
      id,
      name: job.title,
      scope: 'member',
      ownerId: job.memberId,
      on: true,
      updatedAt: this.o.now(),
      nodes: [start, assign],
      edges: [{ id: 'edge', from: start.id, to: assign.id }],
    }
    return this.begin(wf, start, job.ticketId || null, 'Calendar ' + job.id)
  }

  startScheduled(id: string, ticketId: string, eventId: string, time: string): string {
    const wf = this.o.workflows.workflow(id)
    const trig = calendarTrigger(wf, ticketId, time)
    if (!trig || (ticketId && !this.o.tickets.find(ticketId)))
      throw new TeamBadInput('예약 조건이 변경되어 실행하지 않았습니다.')
    if (this.running(id)) throw new TeamBadInput('이미 실행 중인 워크플로입니다.')
    return this.begin(wf, trig, ticketId || null, 'Calendar ' + eventId)
  }

  decide(runId: string, option: string): void {
    const l = this.lives.get(runId)
    const need = l?.run.need
    if (!l || !need) throw new TeamBadInput(`결정을 기다리는 실행이 아니다: ${runId}`)
    if (!need.options.includes(option)) throw new TeamBadInput(`모르는 선택지: ${option}`)
    delete l.run.need
    this.complete(l, need.nodeId, option)
    this.save(l)
  }

  cancel(runId: string): void {
    const l = this.lives.get(runId)
    if (l) return this.close(l, 'canceled')
    const r = this.o.workflows.run(runId)
    if (r.status === 'running' || r.status === 'waiting') this.o.workflows.putRun(ended(r, 'canceled', this.o.now()))
  }

  /** 서버가 다시 켜졌을 때: 돌던 실행은 이어 갈 수 없으니 닫는다. */
  recover(): void {
    for (const r of this.o.workflows.snapshot().runs)
      if (r.status === 'running' || r.status === 'waiting')
        this.o.workflows.putRun({ ...ended(r, 'failed', this.o.now()), error: '서버가 다시 시작돼 멈췄다' })
  }

  onTicket(ev: TicketEvent): void {
    const by = ev.by ? this.workflowOfRun(ev.by) : undefined
    // 워크플로우끼리 티켓 상태를 주고받으며 끝없이 부르지 않게 사슬 길이를 센다.
    const chain = ev.by ? (this.chains.get(ev.by) ?? 0) + 1 : 0
    if (chain > MAX_CHAIN) {
      this.o.log(`워크플로우 사슬이 ${MAX_CHAIN}번을 넘어 멈춘다: ${ticketKey(ev.ticket)}`)
      return
    }
    for (const wf of this.o.workflows.list()) {
      if (!wf.on || wf.id === by) continue
      const trig = wf.nodes.find((n) => n.kind === 'trigger.ticket' && this.matches(wf, n, ev))
      if (trig) this.begin(wf, trig, ev.ticket.id, `${ticketKey(ev.ticket)} · ${ev.kind}`, chain)
    }
  }

  /** 에이전트 상태가 바뀌었을 때(watcher 'agents'). */
  onAgents(): void {
    for (const l of Array.from(this.lives.values())) {
      let changed = false
      for (const [id, a] of Array.from(l.active)) {
        if (a.kind !== 'agent' || !a.sessionId || !a.hostId) continue
        const st = this.o.agents.status(a.hostId, a.sessionId)
        if (st === 'working') {
          if (!a.saw || a.waiting) changed = true
          a.saw = true
          a.waiting = false
          l.run.steps[id] = 'running'
        } else if (st === 'attention') {
          if (!a.waiting) changed = true
          a.saw = true
          a.waiting = true
          l.run.steps[id] = 'waiting'
        } else if (a.saw && st === 'idle') {
          // 목록에서 잠깐 빠지거나(undefined) unknown인 것은 끝이 아니다. 사라진 세션은 제한 시간이 닫는다.
          this.complete(l, id)
          changed = true
        }
        if (l.done) break
      }
      if (changed) this.save(l)
    }
    // 끝난 단계가 있으면 그 팀원을 기다리던 단계를 보낸다.
    this.pump()
  }

  /** 주기 점검: 에이전트 제한 시간과 Schedule 트리거. */
  tick(now: number): void {
    for (const l of Array.from(this.lives.values()))
      for (const [id, a] of l.active)
        if (a.kind === 'agent' && now > a.deadline) {
          this.fail(l, id, '제한 시간을 넘겼다')
          break
        }
    const d = new Date(now)
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    const minute = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()} ${hhmm}`
    for (const wf of this.o.workflows.list()) {
      if (!wf.on) continue
      for (const n of wf.nodes) {
        if (n.kind !== 'trigger.schedule') continue
        const key = `${wf.id}:${n.id}`
        if (typeof n.config.daily === 'string' && n.config.daily === hhmm && !this.fired.has(`${key}@${minute}`)) {
          this.fired.add(`${key}@${minute}`)
          if (!this.running(wf.id)) this.begin(wf, n, null, `Daily ${hhmm}`)
        }
        const mins = Number(n.config.everyMinutes)
        if (Number.isFinite(mins) && mins >= 1) {
          const last = this.every.get(key)
          if (last === undefined) this.every.set(key, now)
          else if (now - last >= mins * 60_000) {
            this.every.set(key, now)
            // 앞 실행이 아직 돌면 겹쳐 돌리지 않는다.
            if (!this.running(wf.id)) this.begin(wf, n, null, `Every ${mins} min`)
          }
        }
      }
    }
  }

  private workflowOfRun(runId: string): string | undefined {
    const l = this.lives.get(runId)
    if (l) return l.wf.id
    try {
      return this.o.workflows.run(runId).workflowId
    } catch {
      return undefined
    }
  }

  private matches(wf: Workflow, n: WorkflowNode, ev: TicketEvent): boolean {
    const c = n.config
    const t = ev.ticket
    if ((c.event ?? 'status') !== ev.kind) return false
    if (typeof c.status === 'string' && c.status && t.status !== c.status) return false
    if (typeof c.tag === 'string' && c.tag && t.tag.toLowerCase() !== c.tag.toLowerCase()) return false
    if (typeof c.memberId === 'string' && c.memberId && t.assigneeId !== c.memberId) return false
    if (wf.scope === 'member' && !c.memberId && t.assigneeId !== wf.ownerId) return false
    if (wf.scope === 'team') {
      const team = this.o.teams.snapshot().teams.find((x) => x.id === wf.ownerId)
      if (team?.pickUp === 'assigned' && !(t.assigneeId && team.memberIds.includes(t.assigneeId))) return false
      // 트리거에 라벨을 따로 적었으면 그 라벨만 본다.
      if (team?.pickUp === 'label' && !c.tag && t.tag.trim().toLowerCase() !== team.name.trim().toLowerCase())
        return false
    }
    return true
  }

  private running(workflowId: string): boolean {
    return [...this.lives.values()].some((l) => l.wf.id === workflowId)
  }

  private begin(wf: Workflow, trig: WorkflowNode, ticketId: string | null, trigger: string, chain = 0): string {
    const run: WorkflowRun = {
      id: this.o.newId(),
      workflowId: wf.id,
      number: this.o.workflows.nextRunNumber(wf.id),
      trigger,
      ticketId,
      status: 'running',
      steps: {},
      startedAt: this.o.now(),
    }
    const l: Live = {
      run,
      wf: structuredClone(wf),
      visits: 0,
      loops: new Map(),
      active: new Map(),
      pending: new Set(),
      done: false,
      nest: 0,
    }
    this.lives.set(run.id, l)
    this.chains.set(run.id, chain)
    if (this.chains.size > 500) this.chains.delete(this.chains.keys().next().value!)
    this.complete(l, trig.id)
    this.save(l)
    return run.id
  }

  private node(l: Live, id: string): WorkflowNode {
    return l.wf.nodes.find((n) => n.id === id)!
  }

  private ticket(l: Live): Ticket | null {
    return l.run.ticketId ? (this.o.tickets.find(l.run.ticketId) ?? null) : null
  }

  /** 노드가 끝났다: 결과에 맞는 선을 따라간다. */
  private complete(l: Live, id: string, outcome?: string): void {
    if (l.done) return
    l.nest++
    try {
      this.follow(l, id, outcome)
    } finally {
      l.nest--
    }
    // 같은 호출 안에서 갈래 하나가 먼저 끝나도, 나머지 갈래를 다 들인 뒤에 끝났는지 본다.
    if (l.nest === 0) this.finishIfIdle(l)
  }

  private follow(l: Live, id: string, outcome?: string): void {
    l.active.delete(id)
    l.run.steps[id] = 'done'
    const node = this.node(l, id)
    const outs = l.wf.edges.filter((e) => e.from === id)
    const next =
      BRANCHING.has(node.kind) && outcome !== undefined
        ? outs.filter((e) => (e.label ?? this.firstOutcome(node)).toLowerCase() === outcome.toLowerCase())
        : outs
    for (const e of next) {
      this.enter(l, e.to)
      if (l.done) return
    }
    for (const p of Array.from(l.pending)) {
      if (l.done) return
      if (l.pending.has(p) && !this.blocked(l, p)) {
        l.pending.delete(p)
        this.execute(l, this.node(l, p))
      }
    }
  }

  private firstOutcome(n: WorkflowNode): string {
    if (n.kind === 'flow.condition') return 'yes'
    if (n.kind === 'flow.loop') return 'done'
    return this.options(n)[0] ?? ''
  }

  /**
   * 합류: 들어오는 선이 둘 이상이면, 이 노드로 오는 앞 경로(이 노드를 지나지 않는) 어디든
   * 아직 돌거나 기다리는 노드가 있는 동안 미룬다.
   */
  private blocked(l: Live, id: string): boolean {
    const into = (x: string) => l.wf.edges.filter((e) => e.to === x).map((e) => e.from)
    if (new Set(into(id)).size < 2) return false
    const seen = new Set<string>()
    const stack = into(id)
    while (stack.length) {
      const x = stack.pop()!
      if (x === id || seen.has(x)) continue
      seen.add(x)
      if (l.active.has(x) || l.pending.has(x)) return true
      stack.push(...into(x))
    }
    return false
  }

  private enter(l: Live, id: string): void {
    if (l.done) return
    if (++l.visits > MAX_VISITS) return this.fail(l, id, `노드 방문이 ${MAX_VISITS}번을 넘었다(끝없는 고리)`)
    if (this.blocked(l, id)) {
      l.pending.add(id)
      return
    }
    l.pending.delete(id)
    this.execute(l, this.node(l, id))
  }

  private finishIfIdle(l: Live): void {
    if (l.done || l.active.size > 0 || l.pending.size > 0) return
    this.close(l, 'done')
  }

  private execute(l: Live, n: WorkflowNode): void {
    try {
      this.run(l, n)
    } catch (e) {
      this.fail(l, n.id, e instanceof Error ? e.message : String(e))
    }
  }

  private run(l: Live, n: WorkflowNode): void {
    const c = n.config
    const ticket = this.ticket(l)
    switch (n.kind) {
      case 'trigger.ticket':
      case 'trigger.schedule':
      case 'trigger.manual':
      case 'flow.parallel':
        return this.complete(l, n.id)
      case 'agent.assign':
      case 'agent.review':
      case 'agent.lead': {
        const who = n.kind === 'agent.lead' && !c.who ? 'lead' : String(c.who ?? 'assignee')
        return this.agent(l, n, who, fillVars(String(c.instructions ?? ''), ticket) || n.title)
      }
      case 'action.git':
        return this.agent(
          l,
          n,
          String(c.who ?? 'previous'),
          `Commit your changes${c.message ? ` with the message "${String(c.message)}"` : ' with a clear message'} and push the current branch.`,
        )
      case 'action.pr':
        return this.agent(
          l,
          n,
          String(c.who ?? 'previous'),
          `Open a pull request from the current branch into ${String(c.base ?? 'main')}. Reply with the PR link.`,
        )
      case 'action.shell': {
        const cmd = String(c.command ?? '').trim()
        if (!cmd) throw new StepError('명령이 비어 있다')
        return this.agent(
          l,
          n,
          String(c.who ?? 'previous'),
          `Run this command in the worktree and report the exit code and the last lines of output:\n${cmd}`,
        )
      }
      case 'flow.condition': {
        const field = c.field === 'status' ? 'status' : 'tag'
        const want = String(c.equals ?? '').toLowerCase()
        const ok = !!ticket && String(ticket[field]).toLowerCase() === want
        return this.complete(l, n.id, ok ? 'yes' : 'no')
      }
      case 'flow.loop': {
        const max = Math.min(100, Math.max(1, Math.floor(Number(c.max ?? 3)) || 3))
        const count = (l.loops.get(n.id) ?? 0) + 1
        l.loops.set(n.id, count)
        return this.complete(l, n.id, count <= max ? 'again' : 'done')
      }
      case 'flow.wait': {
        const sec = Number(c.seconds ?? 60)
        if (!Number.isFinite(sec) || sec < 0 || sec > 86_400)
          throw new StepError(`기다릴 시간이 잘못됐다: ${String(c.seconds)}`)
        l.run.steps[n.id] = 'running'
        l.active.set(n.id, {
          kind: 'wait',
          timer: setTimeout(() => {
            this.complete(l, n.id)
            this.save(l)
          }, sec * 1000),
        })
        return
      }
      case 'human.check':
      case 'human.ask': {
        const options = this.options(n)
        if (options.length === 0) throw new StepError('선택지가 없다')
        l.run.need = { nodeId: n.id, prompt: fillVars(String(c.prompt ?? n.title), ticket), options }
        l.run.steps[n.id] = 'waiting'
        l.active.set(n.id, { kind: 'human' })
        return
      }
      case 'action.status': {
        if (!l.run.ticketId || !ticket) throw new StepError('티켓 없이 시작한 실행이다')
        const status = TICKET_STATUSES.find((s) => s === c.status)
        if (!status) throw new StepError(`모르는 티켓 상태: ${String(c.status)}`)
        this.o.tickets.patch(l.run.ticketId, { status }, l.run.id)
        return this.complete(l, n.id)
      }
      case 'action.notify':
        this.o.workflows.emit('notice', fillVars(String(c.text ?? '') || n.title, ticket))
        return this.complete(l, n.id)
      case 'action.http': {
        const url = String(c.url ?? '')
        if (!/^https?:\/\//.test(url)) throw new StepError(`주소가 http(s)가 아니다: ${url}`)
        l.run.steps[n.id] = 'running'
        l.active.set(n.id, { kind: 'async' })
        void this.o
          .fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ workflow: l.wf.name, run: l.run.id, ticket: ticket ? ticketKey(ticket) : null }),
            signal: AbortSignal.timeout(10_000),
          })
          .then((r) => {
            if (!r.ok) throw new StepError(`HTTP ${r.status}`)
            this.complete(l, n.id)
          })
          .catch((e: Error) => this.fail(l, n.id, e.message))
          .finally(() => this.save(l))
        return
      }
      case 'action.video': {
        const video = this.o.video
        if (!video) throw new StepError('이 서버에는 영상 엔진이 없다')
        const episode = fillVars(String(c.episode ?? ''), ticket).trim()
        if (!episode) throw new StepError('회차 파일(episode.json) 경로가 없다')
        const min = Number(c.timeoutMin ?? 60)
        if (!Number.isFinite(min) || min < 1 || min > 720)
          throw new StepError(`기다릴 시간이 잘못됐다: ${String(c.timeoutMin)}`)
        let jobId: string
        try {
          jobId = video.start({ episode, final: c.final === true })
        } catch (e) {
          throw new StepError((e as Error).message)
        }
        const stop = new AbortController()
        // 닫을 때(close) 렌더도 함께 멈춘다.
        const timer = setTimeout(() => this.fail(l, n.id, `${min}분 안에 끝나지 않아 렌더를 멈췄다`), min * 60_000)
        l.run.steps[n.id] = 'running'
        l.active.set(n.id, { kind: 'video', jobId, timer, stop })
        void video
          .wait(jobId, stop.signal)
          .then((r) => {
            if (l.done || r.status === 'aborted') return
            clearTimeout(timer)
            if (r.status === 'done') return this.complete(l, n.id)
            this.fail(l, n.id, r.status === 'canceled' ? '렌더가 취소됐다' : r.error || '렌더가 실패했다')
          })
          .catch((e: Error) => this.fail(l, n.id, e.message))
          .finally(() => this.save(l))
        return
      }
      default:
        throw new StepError(`실행할 수 없는 노드: ${n.id}(${n.kind})`)
    }
  }

  private options(n: WorkflowNode): string[] {
    if (n.kind === 'human.check') return [...CHECK_OPTIONS]
    const o = n.config.options
    return Array.isArray(o) ? o.map(String).filter(Boolean) : []
  }

  private memberFor(l: Live, who: string): Member {
    const snap = this.o.teams.snapshot()
    let id: string | null | undefined = who
    if (who === 'previous') {
      id = l.lastMember
      if (!id) throw new StepError('앞선 에이전트 단계가 없다')
    } else if (who === 'assignee') {
      id = this.ticket(l)?.assigneeId
      if (!id) throw new StepError('티켓 담당이 없다')
    } else if (who === 'lead') {
      const teams =
        l.wf.scope === 'team'
          ? snap.teams.filter((t) => t.id === l.wf.ownerId)
          : snap.teams.filter((t) => t.memberIds.includes(l.wf.ownerId))
      id = teams.find((t) => t.leadId)?.leadId
      if (!id) throw new StepError('팀 리드가 없다')
    }
    const m = snap.members.find((x) => x.id === id)
    if (!m) throw new StepError(`팀원을 찾지 못했다: ${id}`)
    return m
  }

  private spaceFor(l: Live, m: Member): { hostId: string; worktreeId: string } | null {
    const teams = this.o.teams.snapshot().teams
    const own = l.wf.scope === 'team' ? teams.find((t) => t.id === l.wf.ownerId)?.defaultSpace : undefined
    const any = teams.find((t) => t.memberIds.includes(m.id) && t.defaultSpace)?.defaultSpace
    const bound = m.session ? { hostId: m.session.hostId, worktreeId: m.session.worktreeId } : null
    return own ?? any ?? bound
  }

  /** 이 팀원이 일할 기기의 사용량을 본다. */
  private allowance(l: Live, m: Member): Allowance {
    const live = m.session && this.o.agents.status(m.session.hostId, m.session.sessionId) !== undefined
    const hostId = live ? m.session?.hostId : this.spaceFor(l, m)?.hostId
    return hostId === undefined ? 'ok' : (this.o.allowance?.(hostId, m.engine) ?? 'ok')
  }

  /** 엔진이 한도에 닿았으면 같은 팀에서 다른 엔진을 쓰는 팀원으로 바꾼다. 없으면 그대로 맡긴다. */
  private withinLimit(l: Live, m: Member): Member {
    const state = this.allowance(l, m)
    if (state === 'paused' && l.lastMember === undefined)
      throw new StepError(`${m.name}의 주간 한도가 절반 남아 새 일을 맡기지 않았다`)
    if (state !== 'full') return m
    const { teams, members } = this.o.teams.snapshot()
    const mine = teams.filter((t) =>
      l.wf.scope === 'team' && t.id === l.wf.ownerId ? true : t.memberIds.includes(m.id),
    )
    const ids = new Set(mine.flatMap((t) => t.memberIds))
    const other = members.find((x) => ids.has(x.id) && x.engine !== m.engine && this.allowance(l, x) === 'ok')
    if (other) this.o.workflows.emit('notice', `${m.name}의 한도가 차서 ${other.name}에게 넘겼어요.`)
    return other ?? m
  }

  private agent(l: Live, n: WorkflowNode, who: string, text: string): void {
    const m = this.withinLimit(l, this.memberFor(l, who))
    const live = m.session && this.o.agents.status(m.session.hostId, m.session.sessionId) !== undefined
    const ref = this.spaceFor(l, m)
    if (!live && !ref) throw new StepError(`${m.name}에게 쓸 팀 기본 스페이스가 없다`)
    const min = Number(n.config.timeoutMin ?? 30)
    const limit = (Number.isFinite(min) && min > 0 ? min : 30) * 60_000
    const a: Extract<Active, { kind: 'agent' }> = {
      kind: 'agent',
      memberId: m.id,
      saw: false,
      waiting: false,
      deadline: Number.POSITIVE_INFINITY,
    }
    const send = () => {
      delete a.queued
      a.deadline = this.o.now() + limit
      void this.o.agents
        .dispatch(m, ref, text)
        .then((s) => {
          a.hostId = s.hostId
          a.sessionId = s.sessionId
        })
        .catch((e: Error) => {
          this.fail(l, n.id, e.message)
          this.save(l)
        })
    }
    l.lastMember = m.id
    l.run.steps[n.id] = 'running'
    // 같은 팀원(같은 세션)에 두 단계를 한꺼번에 보내면 첫 idle에 둘 다 끝나 버린다. 차례로 보낸다.
    if (this.memberBusy(m.id)) a.queued = send
    l.active.set(n.id, a)
    if (!a.queued) send()
  }

  private memberBusy(memberId: string): boolean {
    for (const l of this.lives.values())
      for (const a of l.active.values()) if (a.kind === 'agent' && a.memberId === memberId && !a.queued) return true
    return false
  }

  /** 팀원이 비면 기다리던 단계를 보낸다. */
  private pump(): void {
    for (const l of Array.from(this.lives.values()))
      for (const a of Array.from(l.active.values()))
        if (a.kind === 'agent' && a.queued && !this.memberBusy(a.memberId)) a.queued()
  }

  private fail(l: Live, id: string, reason: string): void {
    if (l.done) return
    const n = this.node(l, id)
    l.run.steps[id] = 'failed'
    l.run.error = `${n?.title ?? id}(${id}): ${reason}`
    this.o.log(`워크플로우 실패: ${l.wf.name} ${l.run.error}`)
    this.close(l, 'failed')
  }

  private close(l: Live, status: 'done' | 'failed' | 'canceled'): void {
    if (l.done) return
    l.done = true
    for (const [id, a] of l.active) {
      if (a.kind === 'wait') clearTimeout(a.timer)
      if (a.kind === 'video') {
        clearTimeout(a.timer)
        a.stop.abort()
        // 이미 끝난 작업이면 아무 일도 없다.
        this.o.video?.cancel(a.jobId)
      }
      if (l.run.steps[id] === 'running' || l.run.steps[id] === 'waiting') l.run.steps[id] = 'skipped'
    }
    l.active.clear()
    l.pending.clear()
    this.lives.delete(l.run.id)
    l.run = ended(l.run, status, this.o.now())
    this.save(l)
    this.pump()
  }

  private save(l: Live): void {
    if (!l.done) {
      const waiting = [...l.active.values()].some((a) => a.kind === 'human' || (a.kind === 'agent' && a.waiting))
      l.run.status = waiting ? 'waiting' : 'running'
    }
    this.o.workflows.putRun({ ...l.run, steps: { ...l.run.steps } })
  }
}

function ended(r: WorkflowRun, status: WorkflowRun['status'], at: number): WorkflowRun {
  const { need: _need, ...rest } = r
  return { ...rest, status, endedAt: at }
}
