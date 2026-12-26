import {
  CHECK_OPTIONS,
  NODE_KINDS,
  nodeGroup,
  type NodeKind,
  type Workflow,
  type WorkflowEdge,
  type WorkflowNode,
} from './workflow.js'

/** Rules for editing a workflow graph. Shared by the web editor and the phone app. */
export type WorkflowGraph = Pick<Workflow, 'nodes' | 'edges'>

/** Default settings of a new node. */
const DEFAULT_CONFIG: Record<NodeKind, Record<string, unknown>> = {
  'trigger.ticket': { event: 'status', status: 'progress' },
  'trigger.pr': {},
  'trigger.schedule': { daily: '09:00' },
  'trigger.webhook': {},
  'trigger.manual': {},
  'agent.assign': {
    chatOnly: false,
    who: 'assignee',
    instructions: '{{ticket.key}} · {{ticket.title}}\n\n{{ticket.body}}',
  },
  'agent.review': {
    chatOnly: false,
    who: 'lead',
    instructions: 'Review the changes for {{ticket.key}} and leave fixes as comments.',
  },
  'agent.lead': {
    chatOnly: false,
    who: 'lead',
    instructions: 'Split {{ticket.title}} into parts and hand them to the team.',
  },
  'flow.condition': { field: 'tag', equals: '' },
  'flow.parallel': {},
  'flow.loop': { max: 3 },
  'flow.wait': { seconds: 60 },
  'human.check': { prompt: 'Approve?' },
  'human.ask': { prompt: 'Which way?', options: ['A', 'B'] },
  'action.git': { who: 'previous' },
  'action.pr': { who: 'previous', base: 'main' },
  'action.status': { status: 'review' },
  'action.shell': { who: 'previous', command: '' },
  'action.notify': { text: '{{ticket.key}} · {{ticket.title}}' },
  'action.http': { url: '' },
  'action.video': { episode: '', final: false, timeoutMin: 60 },
}

export const RUNNABLE = new Set<string>(NODE_KINDS.filter((k) => k.runnable).map((k) => k.kind))

/** Results a branching node can produce (edge labels). */
export function outcomes(n: WorkflowNode): string[] {
  if (n.kind === 'human.check') return [...CHECK_OPTIONS]
  if (n.kind === 'human.ask') return Array.isArray(n.config.options) ? n.config.options.map(String) : []
  if (n.kind === 'flow.condition') return ['yes', 'no']
  if (n.kind === 'flow.loop') return ['again', 'done']
  return []
}

/** Creates a new step. If no spot is given, it is placed where it does not overlap other steps. */
export function newNode(kind: NodeKind, title: string, nodes: WorkflowNode[], at?: { x: number; y: number }) {
  let i = nodes.length + 1
  while (nodes.some((n) => n.id === `s${i}`)) i++
  // Moves to the next column and then the next row to find a spot that does not overlap other steps.
  const free = (x: number, y: number) => !nodes.some((n) => Math.abs(n.x - x) < 260 && Math.abs(n.y - y) < 120)
  let spot = at
  for (let k = nodes.length; !spot; k++) {
    const c = { x: 24 + (k % 3) * 290, y: 60 + Math.floor(k / 3) * 150 }
    if (free(c.x, c.y)) spot = c
  }
  return {
    id: `s${i}`,
    kind,
    title,
    sub: '',
    x: spot.x,
    y: spot.y,
    config: structuredClone(DEFAULT_CONFIG[kind]),
  } satisfies WorkflowNode
}

/** Connects two steps. If the step has branches, an unused branch is attached. Nothing changes if they are already connected or it is the same step. */
export function connectSteps<G extends WorkflowGraph>(g: G, from: string, to: string): G {
  if (from === to || g.edges.some((e) => e.from === from && e.to === to)) return g
  const src = g.nodes.find((n) => n.id === from)
  const used = new Set(g.edges.filter((e) => e.from === from).map((e) => e.label))
  const label = src ? outcomes(src).find((o) => !used.has(o)) : undefined
  let i = g.edges.length + 1
  while (g.edges.some((e) => e.id === `e${i}`)) i++
  const edge: WorkflowEdge = { id: `e${i}`, from, to, ...(label ? { label } : {}) }
  return { ...g, edges: [...g.edges, edge] }
}

/** Deletes a step and the edges connected to it. */
export const removeStep = <G extends WorkflowGraph>(g: G, id: string): G => ({
  ...g,
  nodes: g.nodes.filter((n) => n.id !== id),
  edges: g.edges.filter((e) => e.from !== id && e.to !== id),
})

/** Changes the branch name of an edge. Empty text removes the name. */
export const labelEdge = <G extends WorkflowGraph>(g: G, id: string, label: string): G => ({
  ...g,
  edges: g.edges.map((e) => {
    if (e.id !== id) return e
    const { label: _old, ...rest } = e
    return label ? { ...rest, label } : rest
  }),
})

/**
 * Inserts a new step right after the step selected in the list. If there is one next step, it goes in between.
 * After a branching or parallel step it is not inserted in between; one more path is added instead.
 */
export function insertStep<G extends WorkflowGraph>(g: G, node: WorkflowNode, after?: string): G {
  const added = { ...g, nodes: [...g.nodes, node] }
  const src = g.nodes.find((n) => n.id === after)
  if (!src || nodeGroup(node.kind) === 'trigger') return added
  const outs = g.edges.filter((e) => e.from === src.id)
  if (outs.length !== 1 || src.kind === 'flow.parallel' || outcomes(src).length > 0)
    return connectSteps(added, src.id, node.id)
  const old = outs[0]!
  const moved = { ...added, edges: g.edges.map((e) => (e.id === old.id ? { ...e, to: node.id } : e)) }
  return connectSteps(moved, node.id, old.to)
}

/** Removes a step, and if there is one step before and one after, connects the two directly. The branch name of the previous step is kept. */
export function cutStep<G extends WorkflowGraph>(g: G, id: string): G {
  const ins = g.edges.filter((e) => e.to === id)
  const outs = g.edges.filter((e) => e.from === id)
  const next = removeStep(g, id)
  if (ins.length !== 1 || outs.length !== 1) return next
  const edge = { ...ins[0]!, to: outs[0]!.to }
  if (edge.from === edge.to || next.edges.some((e) => e.from === edge.from && e.to === edge.to)) return next
  return { ...next, edges: [...next.edges, edge] }
}
