import * as z from 'zod'
import { TEAM_WORKFLOWS } from './team.js'
import { ticketKey, type Ticket } from './ticket.js'

export const NODE_GROUPS = ['trigger', 'agent', 'flow', 'human', 'action'] as const
export type NodeGroup = (typeof NODE_GROUPS)[number]

/** Node kinds (palette in section 4.11 of the mockup). With runnable false, the palette shows "coming soon" and turning it on is refused. */
export const NODE_KINDS = [
  { kind: 'trigger.ticket', group: 'trigger', runnable: true },
  { kind: 'trigger.pr', group: 'trigger', runnable: false },
  { kind: 'trigger.schedule', group: 'trigger', runnable: true },
  { kind: 'trigger.webhook', group: 'trigger', runnable: false },
  { kind: 'trigger.manual', group: 'trigger', runnable: true },
  { kind: 'agent.assign', group: 'agent', runnable: true },
  { kind: 'agent.review', group: 'agent', runnable: true },
  { kind: 'agent.lead', group: 'agent', runnable: true },
  { kind: 'flow.condition', group: 'flow', runnable: true },
  { kind: 'flow.parallel', group: 'flow', runnable: true },
  { kind: 'flow.loop', group: 'flow', runnable: true },
  { kind: 'flow.wait', group: 'flow', runnable: true },
  { kind: 'human.check', group: 'human', runnable: true },
  { kind: 'human.ask', group: 'human', runnable: true },
  { kind: 'action.git', group: 'action', runnable: true },
  { kind: 'action.pr', group: 'action', runnable: true },
  { kind: 'action.status', group: 'action', runnable: true },
  { kind: 'action.shell', group: 'action', runnable: true },
  { kind: 'action.notify', group: 'action', runnable: true },
  { kind: 'action.http', group: 'action', runnable: true },
  { kind: 'action.video', group: 'action', runnable: true },
] as const satisfies readonly { kind: string; group: NodeGroup; runnable: boolean }[]
export type NodeKind = (typeof NODE_KINDS)[number]['kind']
const KIND_NAMES = NODE_KINDS.map((k) => k.kind) as [NodeKind, ...NodeKind[]]

export function nodeGroup(kind: NodeKind): NodeGroup {
  return kind.split('.')[0] as NodeGroup
}

const Node = z
  .object({
    id: z.string().min(1).max(40),
    kind: z.enum(KIND_NAMES),
    title: z.string().trim().min(1).max(80),
    /** Secondary text of a node (also used in the mobile step list). */
    sub: z.string().max(160),
    x: z.number().finite(),
    y: z.number().finite(),
    config: z.record(z.string(), z.unknown()),
  })
  .strict()
export type WorkflowNode = z.infer<typeof Node>

const Edge = z
  .object({
    id: z.string().min(1).max(40),
    from: z.string().min(1),
    to: z.string().min(1),
    /** Branch names: Human choices, Condition yes/no, Loop again/done. Without one, it is the normal result. */
    label: z.string().trim().max(40).optional(),
  })
  .strict()
export type WorkflowEdge = z.infer<typeof Edge>

/** The graph to save. Edges only connect nodes that exist. */
export const FOLLOWUP_LIMIT = 6
export const WorkflowInput = z
  .object({
    chatRule: z.string().trim().max(800).optional(),
    followUps: z.boolean().optional(),
    name: z.string().trim().min(1).max(64),
    nodes: z.array(Node).max(60),
    edges: z.array(Edge).max(120),
  })
  .strict()
  .superRefine((w, ctx) => {
    const ids = new Set(w.nodes.map((n) => n.id))
    if (ids.size !== w.nodes.length) ctx.addIssue({ code: 'custom', message: 'Node ids overlap' })
    for (const e of w.edges)
      if (!ids.has(e.from) || !ids.has(e.to))
        ctx.addIssue({ code: 'custom', path: ['edges'], message: `Edge connects a missing node: ${e.id}` })
  })
export type WorkflowInput = z.infer<typeof WorkflowInput>

export const WorkflowScope = z.enum(['team', 'member'])
export type WorkflowScope = z.infer<typeof WorkflowScope>

export type Workflow = {
  chatRule?: string | undefined
  followUps?: boolean | undefined
  process?: boolean
  id: string
  scope: WorkflowScope
  /** A team id or a member id. */
  ownerId: string
  name: string
  on: boolean
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  updatedAt: number
}

export type RunStep = 'running' | 'waiting' | 'done' | 'failed' | 'skipped'
export type RunStatus = 'running' | 'waiting' | 'done' | 'failed' | 'canceled'
export const REWORK_LIMIT = 3
/** A section that can repeat is limited to consecutive run steps without branches or external work. */
export function reviewSources(w: Pick<Workflow, 'nodes' | 'edges'>, id: string) {
  const result: WorkflowNode[] = []
  const seen = new Set([id])
  while (true) {
    const incoming = w.edges.filter((e) => e.to === id)
    if (incoming.length !== 1) break
    const prev = w.nodes.find((n) => n.id === incoming[0]!.from)
    if (
      !prev ||
      seen.has(prev.id) ||
      !prev.kind.startsWith('agent.') ||
      prev.config.chatOnly !== false ||
      w.edges.filter((e) => e.from === prev.id).length !== 1
    )
      break
    seen.add(prev.id)
    result.push(prev)
    id = prev.id
  }
  return result
}

export type WorkflowRun = {
  reworks?: { review: string; target: string; issue: string }[]
  followUp?: { from: string; to: string; number: number }
  followUpStop?: 'duplicate' | 'limit' | 'unavailable'
  sessions?: { sessionId: string; hostId: string; worktreeId: string; memberId: string; nodeId: string }[]
  replies?: {
    memberId?: string
    nodeId: string
    name: string
    text: string
    sessionId?: string
    requestedBy?: string
    question?: string
  }[]
  id: string
  workflowId: string
  /** Run number that goes up from 1 for each workflow (#12). */
  number: number
  /** Readable reason for starting (such as `PIT-7 → In progress` or `Manual run`). */
  trigger: string
  ticketId: string | null
  status: RunStatus
  steps: Record<string, RunStep>
  /** The node waiting for a person's decision. */
  need?: { nodeId: string; prompt: string; options: string[] }
  error?: string
  startedAt: number
  endedAt?: number
}

export type WorkflowsSnapshot = { workflows: Workflow[]; runs: WorkflowRun[] }
export type WorkflowServerMessage =
  ({ v: 1; type: 'workflows.changed' } & WorkflowsSnapshot) | { v: 1; type: 'workflow.notice'; text: string }

export const RUNS_KEPT = 20
/** Default choices for a Human check. */
export const CHECK_OPTIONS = ['Approve', 'Reject'] as const

export function unrunnable(wf: Pick<Workflow, 'nodes'>): WorkflowNode[] {
  const off = new Set<string>(NODE_KINDS.filter((k) => !k.runnable).map((k) => k.kind))
  return wf.nodes.filter((n) => off.has(n.kind))
}

/** Order of the mobile step list: breadth first from the trigger. Edges to nodes already seen (going back) are not followed again. */
export function orderSteps(wf: Pick<Workflow, 'nodes' | 'edges'>): WorkflowNode[] {
  const byId = new Map(wf.nodes.map((n) => [n.id, n]))
  const seen = new Set<string>()
  const out: WorkflowNode[] = []
  const queue = wf.nodes.filter((n) => nodeGroup(n.kind) === 'trigger').map((n) => n.id)
  while (queue.length) {
    const id = queue.shift()!
    if (seen.has(id) || !byId.has(id)) continue
    seen.add(id)
    out.push(byId.get(id)!)
    for (const e of wf.edges) if (e.from === id && !seen.has(e.to)) queue.push(e.to)
  }
  for (const n of wf.nodes) if (!seen.has(n.id)) out.push(n)
  return out
}

/** Fills in variables such as `{{ticket.key}}` in the instructions. Without a ticket, ticket variables become empty text. */
export function fillVars(text: string, ticket: Pick<Ticket, 'number' | 'title' | 'body' | 'status' | 'tag'> | null) {
  const vars: Record<string, string> = ticket
    ? {
        'ticket.key': ticketKey(ticket),
        'ticket.title': ticket.title,
        'ticket.body': ticket.body,
        'ticket.status': ticket.status,
        'ticket.tag': ticket.tag,
      }
    : { 'ticket.key': '', 'ticket.title': '', 'ticket.body': '', 'ticket.status': '', 'ticket.tag': '' }
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (all, k: string) => vars[k] ?? all)
}

type Person = { id: string; name: string }
type Template = Pick<Workflow, 'name' | 'nodes' | 'edges'>
const node = (id: string, kind: NodeKind, x: number, y: number, title: string, sub: string, config = {}) => ({
  id,
  kind,
  x,
  y,
  title,
  sub,
  config,
})
const edge = (from: string, to: string, label?: string): WorkflowEdge => ({
  id: `${from}-${to}`,
  from,
  to,
  ...(label ? { label } : {}),
})

/**
 * Templates for a workflow opened for the first time. Member slots in team templates are filled from the start of people, and the rest go to the ticket assignee.
 * In the member template (routine), people[0] is the owner.
 */
export function workflowTemplate(
  scope: WorkflowScope,
  kind: (typeof TEAM_WORKFLOWS)[number] | 'routine',
  people: Person[],
): Template {
  const who = (i: number) => people[i]?.id ?? 'assignee'
  const name = (i: number) => people[i]?.name ?? 'assignee'
  if (scope === 'member' || kind === 'routine') {
    const me = people[0]?.id ?? 'assignee'
    const reviewer = people[1]?.id ?? 'lead'
    return {
      name: 'Personal routine',
      nodes: [
        node('a1', 'trigger.ticket', 24, 60, 'When assigned a ticket', `When assigned to ${name(0)}`, {
          event: 'assigned',
          memberId: me,
        }),
        node('a2', 'agent.assign', 314, 60, 'Gather context', 'Wiki · related PRs · past releases', {
          who: me,
          instructions:
            'Gather context for {{ticket.key}} · {{ticket.title}}: related code, PRs and notes. Do not edit yet.',
        }),
        node('a3', 'agent.assign', 604, 60, 'Plan', 'Leaves a to-do list on the ticket', {
          who: me,
          instructions: 'Turn {{ticket.title}} into a short to-do list. Do not edit yet.',
        }),
        node('a4', 'agent.assign', 604, 210, 'Work', 'Edits and commands in its sandbox', {
          who: me,
          instructions: 'Work through the plan one step at a time. One commit per step.',
        }),
        node('a5', 'action.shell', 314, 210, 'Self-check', 'Build · lint', { who: me, command: 'pnpm check' }),
        node('a7', 'agent.review', 314, 360, 'Request review', `Hand to ${people[1]?.name ?? 'lead'}`, {
          who: reviewer,
          instructions: 'Review the latest changes for {{ticket.key}} and leave fixes as comments.',
        }),
        node('a8', 'action.status', 604, 360, 'Ticket Done', 'Move the ticket to Done', { status: 'done' }),
        node('a9', 'action.notify', 604, 510, 'Report', 'Summary to phone', { text: '{{ticket.key}} is done' }),
      ],
      edges: [
        edge('a1', 'a2'),
        edge('a2', 'a3'),
        edge('a3', 'a4'),
        edge('a4', 'a5'),
        edge('a5', 'a7'),
        edge('a7', 'a8'),
        edge('a8', 'a9'),
      ],
    }
  }
  if (kind === 'blank')
    return {
      name: 'New workflow',
      nodes: [node('n1', 'trigger.manual', 24, 60, 'Manual run', 'Start by hand')],
      edges: [],
    }
  if (kind === 'review')
    return {
      name: 'Ticket review',
      nodes: [
        node('n1', 'trigger.ticket', 24, 60, 'Ticket status changed', 'Moved to In progress', {
          event: 'status',
          status: 'progress',
        }),
        node('n2', 'agent.assign', 314, 60, 'Assign to assignee', 'Work on the ticket', {
          who: 'assignee',
          instructions: '{{ticket.key}} · {{ticket.title}}\n\n{{ticket.body}}',
        }),
        node('n3', 'agent.review', 604, 60, 'Request review', `Hand to ${name(0)}`, {
          who: who(0),
          instructions: 'Review the changes for {{ticket.key}} and leave fixes as comments.',
        }),
        node('n4', 'action.status', 604, 210, 'Move to Review', 'Ticket → Review', { status: 'review' }),
      ],
      edges: [edge('n1', 'n2'), edge('n2', 'n3'), edge('n3', 'n4')],
    }
  return {
    name: 'Release pipeline',
    nodes: [
      node('n1', 'trigger.ticket', 24, 60, 'Ticket status changed', 'Label release · moved to In progress', {
        event: 'status',
        status: 'progress',
        tag: 'release',
      }),
      node('n2', 'agent.assign', 314, 60, `Assign to ${name(0)}`, 'Draft release notes', {
        who: who(0),
        instructions:
          'Read the commits since the last tag and write release notes for {{ticket.title}} in docs/release.',
      }),
      node('n3', 'flow.parallel', 604, 60, 'Parallel', '2 branches · join when both finish'),
      node('n4', 'agent.assign', 314, 210, `Assign to ${name(1)}`, 'Build · package Windows zip', {
        who: who(1),
        instructions: 'Build macOS and Windows for {{ticket.title}} and confirm the zip bundles the MSVC runtime.',
      }),
      node('n5', 'agent.assign', 604, 210, `Assign to ${name(2)}`, 'Run the QA checklist hands-on', {
        who: who(2),
        instructions: 'Run the open items in the QA checklist and record results as a table.',
      }),
      node('n6', 'human.check', 459, 360, 'Human check', 'Needs you · approve release', {
        prompt: 'Approve the release?',
      }),
      node('n7', 'action.pr', 314, 510, 'Open PR and tag', 'chore/release → main', { who: who(0), base: 'main' }),
      node('n8', 'action.notify', 604, 510, 'Notify phone', 'Send release summary', {
        text: '{{ticket.title}} is out',
      }),
    ],
    edges: [
      edge('n1', 'n2'),
      edge('n2', 'n3'),
      edge('n3', 'n4'),
      edge('n3', 'n5'),
      edge('n4', 'n6'),
      edge('n5', 'n6'),
      edge('n6', 'n7', 'Approve'),
      edge('n7', 'n8'),
      edge('n6', 'n2', 'Reject'),
    ],
  }
}

/** In the calendar a manual start comes first, and a ticket trigger is given a real ticket. */
export function calendarTrigger(w: Workflow, ticketId: string, time: string) {
  if (!w.on || unrunnable(w).length || w.nodes.some((n) => n.kind === 'trigger.schedule' && n.config.daily === time))
    return
  return (
    w.nodes.find((n) => n.kind === 'trigger.manual') ??
    w.nodes.find((n) => n.kind === 'trigger.schedule') ??
    (ticketId ? w.nodes.find((n) => n.kind === 'trigger.ticket') : undefined)
  )
}
