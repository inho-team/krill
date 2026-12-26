import { ticketKey, ticketPrompt, type Ticket, type TicketInput, type TicketPatch } from '@pitter/protocol'
import type { Lists } from './lists'

/** The fields of the edit screen. Same limits as the server (title 200, description 8000, label 24, link 200). */
export type TicketForm = { title: string; body: string; tag: string; link: string }

export const LIMITS = { title: 200, body: 8000, tag: 24, link: 200 } as const
export const EMPTY_FORM: TicketForm = { title: '', body: '', tag: '', link: '' }

export const formOf = (t: Ticket): TicketForm => ({ title: t.title, body: t.body, tag: t.tag, link: t.link })

/** The field that keeps it from being saved. undefined if there is none. */
export function formProblem(f: TicketForm): { field: keyof TicketForm; why: 'empty' | 'long' } | undefined {
  if (!f.title.trim()) return { field: 'title', why: 'empty' }
  for (const field of ['title', 'body', 'tag', 'link'] as const) {
    const text = field === 'body' ? f[field] : f[field].trim()
    if (text.length > LIMITS[field]) return { field, why: 'long' }
  }
  return undefined
}

/** The values to send for a new ticket. Empty fields are not sent, so the server's defaults apply. */
export function inputOf(f: TicketForm): TicketInput {
  return {
    title: f.title.trim(),
    ...(f.body.trim() ? { body: f.body } : {}),
    ...(f.tag.trim() ? { tag: f.tag.trim() } : {}),
    ...(f.link.trim() ? { link: f.link.trim() } : {}),
  }
}

/** Holds only the changed fields. undefined if nothing changed. */
export function patchOf(t: Ticket, f: TicketForm): TicketPatch | undefined {
  const next = { title: f.title.trim(), body: f.body, tag: f.tag.trim(), link: f.link.trim() }
  const patch: TicketPatch = {}
  for (const k of ['title', 'body', 'tag', 'link'] as const) if (next[k] !== t[k]) patch[k] = next[k]
  return Object.keys(patch).length ? patch : undefined
}

export type TicketView = {
  ticket: Ticket
  key: string
  /** The name of the assigned Bot. Absent if the Bot was deleted. */
  assignee?: string
  /** The message to send to the Bot when handing it over. */
  prompt: string
}

export function ticketView(l: Lists, id: string): TicketView | undefined {
  const ticket = l.tickets?.find((t) => t.id === id)
  if (!ticket) return undefined
  const assignee = l.teams?.members.find((m) => m.id === ticket.assigneeId)?.name
  return { ticket, key: ticketKey(ticket), prompt: ticketPrompt(ticket), ...(assignee ? { assignee } : {}) }
}
