import {
  CHECK_OPTIONS,
  orderSteps,
  ticketKey,
  unrunnable,
  type NodeKind,
  type RunStatus,
  type RunStep,
  type Workflow,
  type WorkflowNode,
  type WorkflowRun,
} from '@pitter/protocol'
import type { Lists } from './lists'
import type { SessionRef, Status } from './views'

export const RUN_SHAPE: Record<RunStatus | RunStep, Status> = {
  running: 'work',
  waiting: 'need',
  done: 'done',
  failed: 'need',
  canceled: 'idle',
  skipped: 'idle',
}

export const isLive = (r: Pick<WorkflowRun, 'status'>): boolean => r.status === 'running' || r.status === 'waiting'

/** 내가 골라야 이어지는 실행. 에이전트가 묻는 것은 그 대화가 따로 알린다. */
export const runAsks = (l: Lists): WorkflowRun[] =>
  (l.workflows?.runs ?? []).filter((r) => r.need && isLive(r)).sort((a, b) => a.startedAt - b.startedAt)

/** 최근 것이 앞이다. */
export const runsOf = (l: Lists, workflowId: string): WorkflowRun[] =>
  (l.workflows?.runs ?? []).filter((r) => r.workflowId === workflowId).sort((a, b) => b.number - a.number)

/** 워크플로를 가진 팀이나 Bot의 이름. 지워졌으면 없다. */
export const ownerName = (l: Lists, w: Pick<Workflow, 'scope' | 'ownerId'>): string | undefined =>
  (w.scope === 'team' ? l.teams?.teams : l.teams?.members)?.find((x) => x.id === w.ownerId)?.name

export type WorkflowRow = {
  workflow: Workflow
  owner?: string
  /** 도는 것이 있으면 그것, 없으면 마지막 실행. */
  run?: WorkflowRun
}

/** 답을 기다리는 것, 도는 것, 켜 둔 것, 꺼 둔 것 순서로 보인다. */
export function workflowRows(l: Lists): WorkflowRow[] {
  const rank = (r: WorkflowRow) => (r.run?.need ? 0 : r.run && isLive(r.run) ? 1 : r.workflow.on ? 2 : 3)
  return (l.workflows?.workflows ?? [])
    .map((workflow): WorkflowRow => {
      const runs = runsOf(l, workflow.id)
      const run = runs.find((r) => r.need) ?? runs.find(isLive) ?? runs[0]
      const owner = ownerName(l, workflow)
      return { workflow, ...(owner ? { owner } : {}), ...(run ? { run } : {}) }
    })
    .sort((a, b) => rank(a) - rank(b) || a.workflow.name.localeCompare(b.workflow.name))
}

/** 아직 돌릴 수 없는 단계의 제목. 있으면 켜거나 실행할 수 없다. */
export const blockedSteps = (w: Workflow): string[] => unrunnable(w).map((n) => n.title)

/** 이 단계를 맡은 Bot이나 팀. 티켓 담당처럼 실행할 때 정해지는 것은 그 말을 그대로 준다. */
export function whoOf(l: Lists, n: WorkflowNode): { name: string } | { role: 'assignee' | 'lead' | 'previous' } | null {
  const who = n.config.who
  if (typeof who !== 'string') return null
  if (who === 'assignee' || who === 'lead' || who === 'previous') return { role: who }
  const name =
    l.teams?.members.find((m) => m.id === who)?.name ?? l.teams?.teams.find((x) => 'team:' + x.id === who)?.name
  return name ? { name } : null
}

export type StepLine = {
  id: string
  title: string
  kind: NodeKind
  sub: string
  node: WorkflowNode
  /** 이 실행에서의 상태. 아직 오지 않은 단계에는 없다. */
  step?: RunStep
  /** 이 단계가 연 대화. */
  session?: SessionRef
}

export function stepLines(w: Pick<Workflow, 'nodes' | 'edges'>, run?: WorkflowRun): StepLine[] {
  return orderSteps(w).map((node) => {
    const step = run?.steps[node.id]
    const at = run?.sessions?.findLast((s) => s.nodeId === node.id)
    return {
      id: node.id,
      title: node.title,
      kind: node.kind,
      sub: node.sub,
      node,
      ...(step ? { step } : {}),
      ...(at ? { session: { hostId: at.hostId, sessionId: at.sessionId } } : {}),
    }
  })
}

export type RunView = {
  run: WorkflowRun
  /** 예약한 Bot 작업처럼 저장한 워크플로가 없는 실행에는 없다. */
  workflow?: Workflow
  /** 연결한 티켓. */
  ticket?: { id: string; key: string; title: string }
}

export function runView(l: Lists, id: string): RunView | undefined {
  const run = l.workflows?.runs.find((r) => r.id === id)
  if (!run) return undefined
  const workflow = l.workflows?.workflows.find((w) => w.id === run.workflowId)
  const ticket = l.tickets?.find((x) => x.id === run.ticketId)
  return {
    run,
    ...(workflow ? { workflow } : {}),
    ...(ticket ? { ticket: { id: ticket.id, key: ticketKey(ticket), title: ticket.title } } : {}),
  }
}

/** 서버가 영어로 적는 시작 이유를 나눈다. 모르는 것은 온 그대로 보인다. */
export type Trigger =
  | { why: 'manual' | 'calendar' | 'chat' }
  | { why: 'daily'; time: string }
  | { why: 'every'; n: string }
  | { why: 'other'; text: string }
export function triggerOf(text: string): Trigger {
  if (text === 'Manual run') return { why: 'manual' }
  if (text === 'Chat') return { why: 'chat' }
  if (text.startsWith('Calendar ')) return { why: 'calendar' }
  const daily = /^Daily (\d\d:\d\d)$/.exec(text)
  if (daily) return { why: 'daily', time: daily[1]! }
  const every = /^Every (\d+) min$/.exec(text)
  if (every) return { why: 'every', n: every[1]! }
  return { why: 'other', text }
}

/** 사람 확인 단계의 정해진 두 답. 워크플로를 만든 사람이 적은 답은 undefined다. */
export const knownOption = (option: string): 'approve' | 'reject' | undefined =>
  option === CHECK_OPTIONS[0] ? 'approve' : option === CHECK_OPTIONS[1] ? 'reject' : undefined

/** 실행을 누른 뒤 새로 생긴 실행. */
export const startedRun = (runs: WorkflowRun[], workflowId: string, before: ReadonlySet<string>) =>
  runs.filter((r) => r.workflowId === workflowId && !before.has(r.id)).sort((a, b) => b.number - a.number)[0]
