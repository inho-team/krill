import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { type Ticket, type TicketInput, type TicketPatch, type TicketsSnapshot } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { TeamBadInput, TeamNotFound } from './teams.js'

type DocStore = Pick<Store, 'tickets' | 'counters' | 'transaction' | 'afterCommit'>
/** Checks the assignee (whether the member exists). */
type Members = { member(id: string): unknown }

/**
 * Tickets (Pitter's own state). Numbers are kept in the counters table so deleted numbers are not reused.
 * Every change announces a snapshot via 'tickets', and 'ticketEvent' (TicketEvent) for workflows.
 */
export class TicketsService extends EventEmitter {
  private tickets: Ticket[]
  private next: number

  constructor(
    private readonly store: DocStore,
    private readonly members: Members,
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = randomUUID,
  ) {
    super()
    this.tickets = store.tickets.list()
    const saved = store.counters.list().find((c) => c.id === 'ticket')
    this.next = Math.max(saved?.next ?? 1, ...this.tickets.map((t) => t.number + 1))
  }

  snapshot(): TicketsSnapshot {
    return { tickets: this.tickets.map((t) => ({ ...t })) }
  }

  create(input: TicketInput): TicketsSnapshot {
    this.checkAssignee(input.assigneeId)
    const at = this.now()
    const status = input.status ?? 'todo'
    // A new ticket goes to the bottom of its column.
    const order = Math.max(-1, ...this.tickets.filter((t) => t.status === status).map((t) => t.order)) + 1
    const ticket: Ticket = {
      id: this.newId(),
      number: this.next,
      title: input.title,
      body: input.body ?? '',
      tag: input.tag ?? '',
      status,
      assigneeId: input.assigneeId ?? null,
      link: input.link ?? '',
      order,
      createdAt: at,
      updatedAt: at,
    }
    this.store.transaction(() => {
      this.store.counters.save('ticket', { id: 'ticket', next: this.next + 1 }, 0)
      this.save(ticket)
    })
    this.next += 1
    this.tickets.push(ticket)
    const snap = this.changed()
    this.emit('ticketEvent', { kind: 'created', ticket })
    if (ticket.assigneeId) this.emit('ticketEvent', { kind: 'assigned', ticket })
    return snap
  }

  find(id: string): Ticket | undefined {
    return this.tickets.find((x) => x.id === id)
  }

  /** by: id of the workflow run that made this change (so it does not trigger itself). */
  patch(id: string, p: TicketPatch, by?: string): TicketsSnapshot {
    const t = this.ticket(id)
    this.checkAssignee(p.assigneeId)
    // When only the column changes with no order, put it at the bottom of the new column (do not carry over the order from the old one).
    const order =
      p.status && p.status !== t.status && p.order === undefined
        ? Math.max(-1, ...this.tickets.filter((x) => x.status === p.status).map((x) => x.order)) + 1
        : (p.order ?? t.order)
    const next: Ticket = { ...t, ...p, order, updatedAt: this.now() }
    this.replace(next)
    const snap = this.changed()
    const tag = by ? { by } : {}
    if (next.status !== t.status) this.emit('ticketEvent', { kind: 'status', ticket: next, ...tag })
    if (next.assigneeId && next.assigneeId !== t.assigneeId)
      this.emit('ticketEvent', { kind: 'assigned', ticket: next, ...tag })
    return snap
  }

  delete(id: string): TicketsSnapshot {
    this.ticket(id)
    this.store.tickets.delete(id)
    this.tickets = this.tickets.filter((t) => t.id !== id)
    return this.changed()
  }

  /** When a member is deleted, their tickets go back to unassigned. */
  unassign(memberId: string): void {
    const mine = this.tickets.filter((t) => t.assigneeId === memberId)
    if (mine.length === 0) return
    const next = this.tickets.map((t) =>
      t.assigneeId === memberId ? { ...t, assigneeId: null, updatedAt: this.now() } : t,
    )
    for (const [i, t] of next.entries()) if (t !== this.tickets[i]) this.save(t)
    this.store.afterCommit(() => {
      this.tickets = next
      this.changed()
    })
  }

  private checkAssignee(id: string | null | undefined): void {
    if (!id) return
    try {
      this.members.member(id)
    } catch {
      throw new TeamBadInput(`Unknown member: ${id}`)
    }
  }

  private ticket(id: string): Ticket {
    const t = this.tickets.find((x) => x.id === id)
    if (!t) throw new TeamNotFound('Ticket', id)
    return t
  }

  private replace(t: Ticket): void {
    this.save(t)
    this.tickets = this.tickets.map((x) => (x.id === t.id ? t : x))
  }

  private save(t: Ticket): void {
    this.store.tickets.save(t.id, t, t.createdAt)
  }

  private changed(): TicketsSnapshot {
    const snap = this.snapshot()
    this.emit('tickets', snap)
    return snap
  }
}
