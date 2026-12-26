import {
  nodeGroup,
  type Member,
  type NodeGroup,
  type RunStatus,
  type RunStep,
  type WorkflowNode,
} from '@pitter/protocol'

/** Node kind colors (palette colors in mockup section 4.11). */
export const GROUP_COLOR: Record<NodeGroup, string> = {
  trigger: 'var(--green)',
  agent: 'var(--accent)',
  flow: 'var(--purple)',
  human: '#F2685E',
  action: 'var(--blue)',
}
/** Mobile step glyphs (mockup section 5.15). */
export const GROUP_GLYPH: Record<NodeGroup, string> = { trigger: '▶', agent: 'A', flow: '∥', human: '!', action: '→' }

/** Lines for the revert and failure sides (red dashed). */
export const isBackLabel = (label?: string) => !!label && /^(reject|no|again|fail)/i.test(label)

/** The member assigned to the node (only when a member is specified). */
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

/** Node icon: a circle in the member's color if a member is specified, otherwise a rounded square in the kind's color. */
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
