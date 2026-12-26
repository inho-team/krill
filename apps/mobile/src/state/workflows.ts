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

/** Runs that continue only after I choose. What an agent asks is reported separately by its chat. */
export const runAsks = (l: Lists): WorkflowRun[] =>
  (l.workflows?.runs ?? []).filter((r) => r.need && isLive(r)).sort((a, b) => a.startedAt - b.startedAt)

/** Most recent first. */
export const runsOf = (l: Lists, workflowId: string): WorkflowRun[] =>
  (l.workflows?.runs ?? []).filter((r) => r.workflowId === workflowId).sort((a, b) => b.number - a.number)

/** The name of the team or Bot that owns the workflow. Absent if deleted. */
export const ownerName = (l: Lists, w: Pick<Workflow, 'scope' | 'ownerId'>): string | undefined =>
  (w.scope === 'team' ? l.teams?.teams : l.teams?.members)?.find((x) => x.id === w.ownerId)?.name

export type WorkflowRow = {
  workflow: Workflow
  owner?: string
  /** The one running if any, otherwise the last run. */
  run?: WorkflowRun
}

/** Shown in this order: waiting for an answer, running, turned on, turned off. */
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

/** The title of a step that cannot run yet. If there is one, the workflow cannot be turned on or run. */
export const blockedSteps = (w: Workflow): string[] => unrunnable(w).map((n) => n.title)

/** The Bot or team responsible for this step. If it is decided at run time, such as the ticket's assignee, returns those words as is. */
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
  /** The state in this run. Absent for steps not reached yet. */
  step?: RunStep
  /** The chat this step opened. */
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
  /** Absent for runs without a saved workflow, such as a scheduled Bot job. */
  workflow?: Workflow
  /** The linked ticket. */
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

/** Breaks down the start reason the server writes in English. An unknown one shows as it came. */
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

/** The two fixed answers of a human check step. undefined for answers written by the workflow's author. */
export const knownOption = (option: string): 'approve' | 'reject' | undefined =>
  option === CHECK_OPTIONS[0] ? 'approve' : option === CHECK_OPTIONS[1] ? 'reject' : undefined

/** The run created after pressing run. */
export const startedRun = (runs: WorkflowRun[], workflowId: string, before: ReadonlySet<string>) =>
  runs.filter((r) => r.workflowId === workflowId && !before.has(r.id)).sort((a, b) => b.number - a.number)[0]
