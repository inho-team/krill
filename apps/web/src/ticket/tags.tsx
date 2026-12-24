import { memberStatus, type AgentSummary, type Member, type Ticket, type TicketStatus } from '@pitter/protocol'
import type { CSSProperties } from 'react'

/** 시안 4.0.5절 태그 색. 그 밖의 태그는 회색. */
const TAGS: Record<string, { bg: string; fg: string }> = {
  gui: { bg: 'var(--tagblue)', fg: 'var(--blue)' },
  editor: { bg: 'var(--taggreen)', fg: 'var(--green)' },
  windows: { bg: 'var(--tagamber)', fg: '#E8B86B' },
  wiki: { bg: 'var(--tagpurple)', fg: 'var(--purple)' },
}
export const KNOWN_TAGS = ['GUI', 'Editor', 'Windows', 'Wiki', 'Release']

export function TagPill({ tag, style }: { tag: string; style?: CSSProperties }) {
  if (!tag) return null
  const c = TAGS[tag.toLowerCase()] ?? { bg: 'var(--taggray)', fg: 'var(--text3)' }
  return (
    <span
      style={{ padding: '1px 6px', borderRadius: 4, background: c.bg, color: c.fg, whiteSpace: 'nowrap', ...style }}
    >
      {tag}
    </span>
  )
}

/** 칸반 열 점 색(시안 4.7절). */
export const STATUS_DOT: Record<TicketStatus, string> = {
  todo: 'var(--muted2)',
  progress: 'var(--accent)',
  review: 'var(--purple)',
  done: 'var(--blue)',
}

/** 목록 묶음 순서(시안 4.0.5·5.5절): In progress → To do → Review → Done. */
export const LIST_ORDER: TicketStatus[] = ['progress', 'todo', 'review', 'done']

/** 담당 점 색: 담당 팀원 상태를 따른다. 미배정은 muted2. */
export function assigneeDot(m: Member | undefined, agents: Record<string, AgentSummary[]>): string {
  if (!m) return 'var(--muted2)'
  const s = memberStatus(m, agents)
  return s === 'need' ? '#F2685E' : s === 'work' ? 'var(--accent)' : s === 'done' ? 'var(--blue)' : 'var(--muted2)'
}

export const assigneeOf = (t: Ticket, members: Member[]) =>
  t.assigneeId ? members.find((m) => m.id === t.assigneeId) : undefined
