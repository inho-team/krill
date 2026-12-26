import {
  nodeGroup,
  orderSteps,
  outcomes,
  reviewSources,
  WorkflowInput,
  type NodeKind,
  type Workflow,
  type WorkflowNode,
  type WorkflowScope,
} from '@pitter/protocol'
import { places } from './delegate'
import type { Lists } from './lists'
import { readTime, type Option } from './schedule'

/** The part edited on the phone. Turning it on and off is not included. */
export type Draft = Pick<Workflow, 'name' | 'nodes' | 'edges' | 'chatRule' | 'followUps'>

export const draftOf = (w: Workflow): Draft => ({
  name: w.name,
  nodes: w.nodes,
  edges: w.edges,
  chatRule: w.chatRule,
  followUps: w.followUps,
})

/** Ignores key order and empty values. */
const plain = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    typeof x === 'object' && x !== null && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  )
export const sameDraft = (a: Draft, b: Draft): boolean => plain(a) === plain(b)

/** The content when editing started, and its updatedAt. */
export type Base = { draft: Draft; at: number }
export const baseOf = (w: Workflow): Base => ({ draft: draftOf(w), at: w.updatedAt })

/** The one being edited. If nothing was edited yet, the screen shows the one in the current list as is. */
export type Edit = { base: Base; draft: Draft }

/**
 * Compares with the one in the current list. moved means another device changed the content meanwhile.
 * If it was only turned on or off, the content is the same, so save with the later updatedAt.
 */
export function standing({ base, draft }: Edit, live: Workflow): { dirty: boolean; moved: boolean; at: number } {
  const now = draftOf(live)
  const same = sameDraft(base.draft, now)
  // If a save that got no reply actually worked, the list becomes the same as mine. Nothing is left to edit.
  const dirty = !sameDraft(draft, base.draft) && !sameDraft(draft, now)
  return { dirty, moved: dirty && !same, at: same ? live.updatedAt : base.at }
}

/** The settings fields of one step. The screen draws them from this list. */
export type StepField =
  | { type: 'text' | 'long'; key: string; label: FieldLabel; vars?: true }
  | { type: 'time'; key: string; label: FieldLabel }
  | { type: 'number'; key: string; label: FieldLabel; min: number; usual?: number }
  | { type: 'pick'; key: string; label: FieldLabel; from: PickSource; usual?: string }
  | { type: 'check'; key: string; label: FieldLabel }
  | { type: 'options' }
  | { type: 'work' }
export type PickSource = 'event' | 'anyStatus' | 'status' | 'person' | 'who' | 'whoOrPrevious' | 'ticketField'
export type FieldLabel =
  | 'event'
  | 'status'
  | 'tag'
  | 'assignedTo'
  | 'daily'
  | 'every'
  | 'who'
  | 'instructions'
  | 'timeout'
  | 'commit'
  | 'base'
  | 'command'
  | 'field'
  | 'equals'
  | 'times'
  | 'seconds'
  | 'prompt'
  | 'moveTo'
  | 'message'
  | 'url'
  | 'episode'
  | 'final'

const BOT: StepField[] = [
  { type: 'pick', key: 'who', label: 'who', from: 'who' },
  { type: 'long', key: 'instructions', label: 'instructions', vars: true },
  { type: 'work' },
  { type: 'number', key: 'timeoutMin', label: 'timeout', min: 1, usual: 30 },
]
const WHO: StepField = { type: 'pick', key: 'who', label: 'who', from: 'whoOrPrevious' }
const PROMPT: StepField = { type: 'long', key: 'prompt', label: 'prompt', vars: true }

const FIELDS: Record<NodeKind, StepField[]> = {
  'trigger.ticket': [
    { type: 'pick', key: 'event', label: 'event', from: 'event', usual: 'status' },
    { type: 'pick', key: 'status', label: 'status', from: 'anyStatus' },
    { type: 'text', key: 'tag', label: 'tag' },
    { type: 'pick', key: 'memberId', label: 'assignedTo', from: 'person' },
  ],
  'trigger.pr': [],
  'trigger.schedule': [
    { type: 'time', key: 'daily', label: 'daily' },
    { type: 'number', key: 'everyMinutes', label: 'every', min: 1 },
  ],
  'trigger.webhook': [],
  'trigger.manual': [],
  'agent.assign': BOT,
  'agent.review': BOT,
  'agent.lead': BOT,
  'flow.condition': [
    { type: 'pick', key: 'field', label: 'field', from: 'ticketField', usual: 'tag' },
    { type: 'text', key: 'equals', label: 'equals' },
  ],
  'flow.parallel': [],
  'flow.loop': [{ type: 'number', key: 'max', label: 'times', min: 1 }],
  'flow.wait': [{ type: 'number', key: 'seconds', label: 'seconds', min: 0 }],
  'human.check': [PROMPT],
  'human.ask': [PROMPT, { type: 'options' }],
  'action.git': [WHO, { type: 'text', key: 'message', label: 'commit', vars: true }],
  'action.pr': [WHO, { type: 'text', key: 'base', label: 'base' }],
  'action.status': [{ type: 'pick', key: 'status', label: 'moveTo', from: 'status' }],
  'action.shell': [WHO, { type: 'text', key: 'command', label: 'command', vars: true }],
  'action.notify': [{ type: 'text', key: 'text', label: 'message', vars: true }],
  'action.http': [{ type: 'text', key: 'url', label: 'url' }],
  'action.video': [
    { type: 'text', key: 'episode', label: 'episode' },
    { type: 'check', key: 'final', label: 'final' },
    { type: 'number', key: 'timeoutMin', label: 'timeout', min: 1, usual: 60 },
  ],
}

/** An assignee is chosen only in a team's workflow. */
export const fieldsOf = (n: WorkflowNode, scope: WorkflowScope): StepField[] =>
  FIELDS[n.kind].filter((f) => scope === 'team' || !(f.type === 'pick' && f.from === 'person'))

export const readOptions = (text: string): string[] => [
  ...new Set(
    text
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  ),
]

/** Why it cannot be saved. Without step, the problem is the workflow's name. */
export type DraftProblem = { what: 'name' | 'title' | 'time' | 'number' | 'option' | 'long'; step?: WorkflowNode }

function stepProblem(n: WorkflowNode, scope: WorkflowScope): DraftProblem['what'] | undefined {
  if (!n.title.trim()) return 'title'
  if (n.kind === 'human.ask' && outcomes(n).some((o) => o.length > 40)) return 'option'
  for (const f of fieldsOf(n, scope)) {
    if (f.type !== 'time' && f.type !== 'number') continue
    const v = n.config[f.key]
    if (v === undefined || v === '') continue
    if (f.type === 'time' && readTime(String(v)) === undefined) return 'time'
    if (f.type === 'number' && !(typeof v === 'number' && Number.isInteger(v) && v >= f.min)) return 'number'
  }
  return undefined
}

export function draftProblem(d: Draft, scope: WorkflowScope): DraftProblem | undefined {
  if (!d.name.trim()) return { what: 'name' }
  for (const step of d.nodes) {
    const what = stepProblem(step, scope)
    if (what) return { what, step }
  }
  return WorkflowInput.safeParse(inputOf(d)).success ? undefined : { what: 'long' }
}

/** The form sent to the server. Times are normalized like 09:00 and empty fields are left out. */
export function inputOf(d: Draft): WorkflowInput {
  return {
    name: d.name.trim(),
    nodes: d.nodes.map((n) => {
      const config = Object.fromEntries(Object.entries(n.config).filter(([, v]) => v !== undefined))
      if (n.kind === 'trigger.schedule' && typeof config.daily === 'string') {
        const time = readTime(config.daily)
        if (time) config.daily = time
        else delete config.daily
      }
      return { ...n, title: n.title.trim(), config }
    }),
    edges: d.edges,
    ...(d.chatRule === undefined ? {} : { chatRule: d.chatRule }),
    ...(d.followUps === undefined ? {} : { followUps: d.followUps }),
  }
}

/** The initial choice of where to insert a new step: the last step in running order with nothing after it. */
export const lastStep = (d: Draft): string | undefined => {
  const order = orderSteps(d)
  return (order.findLast((n) => !d.edges.some((e) => e.from === n.id)) ?? order.at(-1))?.id
}

/** Whether this workflow can start from a chat. It must start by manual run or schedule and have a Bot step. */
export const chatReady = (d: Draft): boolean =>
  d.nodes.some((n) => n.kind === 'trigger.manual' || n.kind === 'trigger.schedule') &&
  d.nodes.some((n) => nodeGroup(n.kind) === 'agent')

/** A team is written as `team:<id>`. A team without a lead cannot be given work. */
export function whoOptions(l: Lists): Option[] {
  const members = l.teams?.members ?? []
  return [
    ...members.map((m) => ({ id: m.id, label: m.name })),
    ...(l.teams?.teams ?? []).map((x) => {
      const lead = members.find((m) => m.id === x.leadId)
      return { id: `team:${x.id}`, label: lead ? `${x.name} · ${lead.name}` : x.name, disabled: !lead }
    }),
  ]
}

export type Workspace = { hostId: string; worktreeId: string }
export const spaceKey = (w: Workspace): string => JSON.stringify([w.hostId, w.worktreeId])
export const workspaceOf = (n: WorkflowNode): Workspace | undefined => {
  const w = n.config.workspace as Partial<Workspace> | undefined
  return typeof w?.hostId === 'string' && typeof w.worktreeId === 'string'
    ? { hostId: w.hostId, worktreeId: w.worktreeId }
    : undefined
}
export const spaceOptions = (l: Lists): (Option & { space: Workspace })[] =>
  places(l).map((p) => {
    const space = { hostId: p.hostId, worktreeId: p.worktreeId }
    return { id: spaceKey(space), label: `${p.repo} · ${p.name}`, help: p.host, space }
  })

/** Steps that can be redone when a review fails. One that can no longer be chosen because its path was cut is kept, so it can be unselected. */
export function reviewChoices(d: Draft, n: WorkflowNode): { id: string; title?: string; on: boolean }[] {
  const picked = Array.isArray(n.config.reviewTargets)
    ? n.config.reviewTargets.filter((v): v is string => typeof v === 'string')
    : []
  const able = reviewSources(d, n.id)
  return [
    ...able.map((x) => ({ id: x.id, title: x.title, on: picked.includes(x.id) })),
    ...picked.filter((id) => !able.some((x) => x.id === id)).map((id) => ({ id, on: true })),
  ]
}

/** The owner of a new workflow. The value is `team:<id>` or `member:<id>`. */
export function ownerOptions(l: Lists): Option[] {
  return [
    ...(l.teams?.teams ?? []).map((x) => ({ id: `team:${x.id}`, label: x.name })),
    ...(l.teams?.members ?? []).map((m) => ({ id: `member:${m.id}`, label: m.name })),
  ]
}
export function readOwner(value: string): { scope: WorkflowScope; ownerId: string } | undefined {
  const m = /^(team|member):(.+)$/.exec(value)
  return m ? { scope: m[1] as WorkflowScope, ownerId: m[2]! } : undefined
}
