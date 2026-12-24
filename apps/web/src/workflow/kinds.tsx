import {
  NODE_KINDS,
  nodeGroup,
  type Member,
  type NodeGroup,
  type NodeKind,
  type RunStatus,
  type RunStep,
  type WorkflowNode,
} from '@pitter/protocol'

/** 노드 종류 색(시안 4.11절 팔레트 색). */
export const GROUP_COLOR: Record<NodeGroup, string> = {
  trigger: 'var(--green)',
  agent: 'var(--accent)',
  flow: 'var(--purple)',
  human: '#F2685E',
  action: 'var(--blue)',
}
/** 모바일 단계 글리프(시안 5.15절). */
export const GROUP_GLYPH: Record<NodeGroup, string> = { trigger: '▶', agent: 'A', flow: '∥', human: '!', action: '→' }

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
  if (n.kind === 'human.check') return ['Approve', 'Reject']
  if (n.kind === 'human.ask') return Array.isArray(n.config.options) ? n.config.options.map(String) : []
  if (n.kind === 'flow.condition') return ['yes', 'no']
  if (n.kind === 'flow.loop') return ['again', 'done']
  return []
}

/** 되돌림·실패 쪽 선(빨간 점선). */
export const isBackLabel = (label?: string) => !!label && /^(reject|no|again|fail)/i.test(label)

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

/** 노드에 맡긴 팀원(지정 팀원일 때만). */
export function nodeMember(n: WorkflowNode, members: Member[]): Member | undefined {
  if (nodeGroup(n.kind) !== 'agent' && !['action.git', 'action.pr', 'action.shell'].includes(n.kind)) return undefined
  return members.find((m) => m.id === n.config.who)
}

type Badge = { bg: string; fg: string; key: string }
export const STEP_BADGE: Record<RunStep, Badge> = {
  running: { bg: 'var(--tagamber)', fg: 'var(--hash)', key: 'wf.step.running' },
  waiting: { bg: 'var(--redbg)', fg: 'var(--redtext)', key: 'wf.step.waiting' },
  done: { bg: 'var(--tagblue)', fg: 'var(--blue)', key: 'wf.step.done' },
  failed: { bg: 'var(--redbg)', fg: 'var(--redtext)', key: 'wf.step.failed' },
  skipped: { bg: 'var(--taggray)', fg: 'var(--text4)', key: 'wf.step.skipped' },
}
export const RUN_BADGE: Record<RunStatus, Badge> = {
  running: STEP_BADGE.running,
  waiting: STEP_BADGE.waiting,
  done: STEP_BADGE.done,
  failed: STEP_BADGE.failed,
  canceled: { bg: 'var(--taggray)', fg: 'var(--text4)', key: 'wf.run.canceled' },
}

export function BadgePill({ badge, label }: { badge: Badge; label: string }) {
  return (
    <span
      style={{
        padding: '0 6px',
        lineHeight: '17px',
        borderRadius: 4,
        fontSize: 10.5,
        fontWeight: 600,
        background: badge.bg,
        color: badge.fg,
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </span>
  )
}

/** 노드 아이콘: 지정 팀원이면 팀원색 원, 아니면 종류 색 둥근 네모. */
export function NodeIcon({ node, members, size = 28 }: { node: WorkflowNode; members: Member[]; size?: number }) {
  const m = nodeMember(node, members)
  const g = nodeGroup(node.kind)
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        flex: 'none',
        borderRadius: m ? '50%' : size * 0.28,
        background: m ? m.color : `color-mix(in srgb, ${GROUP_COLOR[g]} 18%, transparent)`,
        color: m ? '#fff' : GROUP_COLOR[g],
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: size * 0.45,
        fontWeight: 700,
      }}
    >
      {m ? [...m.name][0] : GROUP_GLYPH[g]}
    </span>
  )
}
