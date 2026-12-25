import {
  CHECK_OPTIONS,
  NODE_KINDS,
  nodeGroup,
  type NodeKind,
  type Workflow,
  type WorkflowEdge,
  type WorkflowNode,
} from './workflow.js'

/** 워크플로우 그래프를 고치는 규칙. 웹 편집기와 폰 앱이 함께 쓴다. */
export type WorkflowGraph = Pick<Workflow, 'nodes' | 'edges'>

/** 새 노드의 기본 설정. */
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

/** 갈래 노드가 낼 수 있는 결과(선 라벨). */
export function outcomes(n: WorkflowNode): string[] {
  if (n.kind === 'human.check') return [...CHECK_OPTIONS]
  if (n.kind === 'human.ask') return Array.isArray(n.config.options) ? n.config.options.map(String) : []
  if (n.kind === 'flow.condition') return ['yes', 'no']
  if (n.kind === 'flow.loop') return ['again', 'done']
  return []
}

/** 새 단계를 만든다. 자리를 주지 않으면 다른 단계와 겹치지 않는 곳에 놓는다. */
export function newNode(kind: NodeKind, title: string, nodes: WorkflowNode[], at?: { x: number; y: number }) {
  let i = nodes.length + 1
  while (nodes.some((n) => n.id === `s${i}`)) i++
  // 옆 칸, 다음 줄로 옮기며 다른 단계와 겹치지 않는 자리를 찾는다.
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

/** 두 단계를 잇는다. 갈래가 있는 단계면 아직 안 쓴 갈래를 붙인다. 이미 이었거나 자기 자신이면 그대로 둔다. */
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

/** 단계와 그 단계에 이어진 선을 지운다. */
export const removeStep = <G extends WorkflowGraph>(g: G, id: string): G => ({
  ...g,
  nodes: g.nodes.filter((n) => n.id !== id),
  edges: g.edges.filter((e) => e.from !== id && e.to !== id),
})

/** 선의 갈래 이름을 바꾼다. 빈 글이면 이름을 뗀다. */
export const labelEdge = <G extends WorkflowGraph>(g: G, id: string, label: string): G => ({
  ...g,
  edges: g.edges.map((e) => {
    if (e.id !== id) return e
    const { label: _old, ...rest } = e
    return label ? { ...rest, label } : rest
  }),
})

/**
 * 목록에서 고른 단계 바로 다음에 새 단계를 넣는다. 다음 단계가 하나면 그 사이에 끼운다.
 * 갈래나 병렬 단계 다음이면 끼우지 않고 새 길을 하나 더 낸다.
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

/** 단계를 빼고, 앞뒤 단계가 하나씩이면 둘을 바로 잇는다. 앞 단계의 갈래 이름은 그대로 둔다. */
export function cutStep<G extends WorkflowGraph>(g: G, id: string): G {
  const ins = g.edges.filter((e) => e.to === id)
  const outs = g.edges.filter((e) => e.from === id)
  const next = removeStep(g, id)
  if (ins.length !== 1 || outs.length !== 1) return next
  const edge = { ...ins[0]!, to: outs[0]!.to }
  if (edge.from === edge.to || next.edges.some((e) => e.from === edge.from && e.to === edge.to)) return next
  return { ...next, edges: [...next.edges, edge] }
}
