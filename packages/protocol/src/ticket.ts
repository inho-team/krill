import * as z from 'zod'
import type { AgentSummary } from './agent.js'
import { memberStatus, type Member } from './team.js'

/** 칸반 열 순서(시안 4.7절): To do · In progress · Review · Done. */
export const TICKET_STATUSES = ['todo', 'progress', 'review', 'done'] as const
export type TicketStatus = (typeof TICKET_STATUSES)[number]
/** 티켓 키 앞글자(PIT-40). */
export const TICKET_KEY_PREFIX = 'PIT'
/** 이름이 krill이던 때의 앞글자. 이미 적어 둔 링크와 명령이 통하도록 읽을 때만 받는다. */
export const OLD_TICKET_KEY_PREFIX = 'KRL'

const Fields = {
  title: z.string().trim().min(1).max(200),
  body: z.string().max(8000),
  tag: z.string().trim().max(24),
  status: z.enum(TICKET_STATUSES),
  assigneeId: z.string().min(1).nullable(),
  link: z.string().trim().max(200),
}

export const TicketInput = z.object(Fields).partial().extend({ title: Fields.title }).strict()
export type TicketInput = z.infer<typeof TicketInput>
export const TicketPatch = z
  .object({ ...Fields, order: z.number().finite() })
  .partial()
  .strict()
export type TicketPatch = z.infer<typeof TicketPatch>

export type Ticket = {
  id: string
  /** 키 번호. 1부터 올라가고 지워도 다시 쓰지 않는다. */
  number: number
  title: string
  body: string
  tag: string
  status: TicketStatus
  assigneeId: string | null
  /** 카드 추가 문구로 보이는 링크 글자(예 `PR #52`). */
  link: string
  /** 같은 열 안 순서(작을수록 위). */
  order: number
  createdAt: number
  updatedAt: number
}

export type TicketsSnapshot = { tickets: Ticket[] }
export type TicketServerMessage = { v: 1; type: 'tickets.changed' } & TicketsSnapshot

export const ticketKey = (t: Pick<Ticket, 'number'>): string => `${TICKET_KEY_PREFIX}-${t.number}`

/** 팀원에게 보낼 티켓 프롬프트: 키 · 제목, 빈 줄, 설명. */
export function ticketPrompt(t: Ticket): string {
  const head = `${ticketKey(t)} · ${t.title}`
  return t.body.trim() ? `${head}\n\n${t.body.trim()}` : head
}

/** 열 안 순서: order, 같으면 번호. */
export function sortTickets(list: Ticket[]): Ticket[] {
  return [...list].sort((a, b) => a.order - b.order || a.number - b.number)
}

/** 카드 추가 문구: 담당 팀원이 도움이 필요하면 'need', 아니면 링크 글자. */
export function ticketNote(
  t: Ticket,
  members: Member[],
  sessions: Record<string, AgentSummary[]>,
): 'need' | string | undefined {
  const m = t.assigneeId ? members.find((x) => x.id === t.assigneeId) : undefined
  if (m && memberStatus(m, sessions) === 'need') return 'need'
  return t.link || undefined
}
