import * as z from 'zod'
import type { AgentSummary } from './agent.js'
import { memberStatus, type Member } from './team.js'

/** Order of kanban columns (section 4.7 of the mockup): To do · In progress · Review · Done. */
export const TICKET_STATUSES = ['todo', 'progress', 'review', 'done'] as const
export type TicketStatus = (typeof TICKET_STATUSES)[number]
/** Prefix of ticket keys (PIT-40). */
export const TICKET_KEY_PREFIX = 'PIT'
/** Prefix from when the name was krill. Accepted only when reading, so that links and commands written earlier still work. */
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
  /** Key number. Goes up from 1 and is not reused after deletion. */
  number: number
  title: string
  body: string
  tag: string
  status: TicketStatus
  assigneeId: string | null
  /** Link text shown as the card's extra text (for example `PR #52`). */
  link: string
  /** Order within the same column (smaller is higher). */
  order: number
  createdAt: number
  updatedAt: number
}

export type TicketsSnapshot = { tickets: Ticket[] }
export type TicketServerMessage = { v: 1; type: 'tickets.changed' } & TicketsSnapshot

export const ticketKey = (t: Pick<Ticket, 'number'>): string => `${TICKET_KEY_PREFIX}-${t.number}`

/** Ticket prompt to send to a member: key · title, a blank line, then the description. */
export function ticketPrompt(t: Ticket): string {
  const head = `${ticketKey(t)} · ${t.title}`
  return t.body.trim() ? `${head}\n\n${t.body.trim()}` : head
}

/** Order within a column: order, then number if equal. */
export function sortTickets(list: Ticket[]): Ticket[] {
  return [...list].sort((a, b) => a.order - b.order || a.number - b.number)
}

/** The card's extra text: 'need' if the assigned member needs help, otherwise the link text. */
export function ticketNote(
  t: Ticket,
  members: Member[],
  sessions: Record<string, AgentSummary[]>,
): 'need' | string | undefined {
  const m = t.assigneeId ? members.find((x) => x.id === t.assigneeId) : undefined
  if (m && memberStatus(m, sessions) === 'need') return 'need'
  return t.link || undefined
}
