import { ticketKey, ticketPrompt, type Ticket, type TicketInput, type TicketPatch } from '@pitter/protocol'
import type { Lists } from './lists'

/** 고치는 화면의 칸. 서버의 한도와 같다(제목 200, 설명 8000, 꼬리표 24, 링크 200). */
export type TicketForm = { title: string; body: string; tag: string; link: string }

export const LIMITS = { title: 200, body: 8000, tag: 24, link: 200 } as const
export const EMPTY_FORM: TicketForm = { title: '', body: '', tag: '', link: '' }

export const formOf = (t: Ticket): TicketForm => ({ title: t.title, body: t.body, tag: t.tag, link: t.link })

/** 저장할 수 없는 까닭이 있는 칸. 없으면 undefined다. */
export function formProblem(f: TicketForm): { field: keyof TicketForm; why: 'empty' | 'long' } | undefined {
  if (!f.title.trim()) return { field: 'title', why: 'empty' }
  for (const field of ['title', 'body', 'tag', 'link'] as const) {
    const text = field === 'body' ? f[field] : f[field].trim()
    if (text.length > LIMITS[field]) return { field, why: 'long' }
  }
  return undefined
}

/** 새 티켓으로 보낼 값. 빈 칸은 보내지 않아 서버의 기본값을 쓴다. */
export function inputOf(f: TicketForm): TicketInput {
  return {
    title: f.title.trim(),
    ...(f.body.trim() ? { body: f.body } : {}),
    ...(f.tag.trim() ? { tag: f.tag.trim() } : {}),
    ...(f.link.trim() ? { link: f.link.trim() } : {}),
  }
}

/** 바뀐 칸만 담는다. 바뀐 것이 없으면 undefined다. */
export function patchOf(t: Ticket, f: TicketForm): TicketPatch | undefined {
  const next = { title: f.title.trim(), body: f.body, tag: f.tag.trim(), link: f.link.trim() }
  const patch: TicketPatch = {}
  for (const k of ['title', 'body', 'tag', 'link'] as const) if (next[k] !== t[k]) patch[k] = next[k]
  return Object.keys(patch).length ? patch : undefined
}

export type TicketView = {
  ticket: Ticket
  key: string
  /** 맡은 Bot의 이름. 지워진 Bot이면 없다. */
  assignee?: string
  /** 맡길 때 Bot에게 보낼 말. */
  prompt: string
}

export function ticketView(l: Lists, id: string): TicketView | undefined {
  const ticket = l.tickets?.find((t) => t.id === id)
  if (!ticket) return undefined
  const assignee = l.teams?.members.find((m) => m.id === ticket.assigneeId)?.name
  return { ticket, key: ticketKey(ticket), prompt: ticketPrompt(ticket), ...(assignee ? { assignee } : {}) }
}
