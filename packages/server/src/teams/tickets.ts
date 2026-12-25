import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { type Ticket, type TicketInput, type TicketPatch, type TicketsSnapshot } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { TeamBadInput, TeamNotFound } from './teams.js'

type DocStore = Pick<Store, 'tickets' | 'counters' | 'transaction' | 'afterCommit'>
/** 담당 확인용(팀원이 있는가). */
type Members = { member(id: string): unknown }

/**
 * 티켓(Pitter 고유 상태). 번호는 counters 테이블에 두어 지운 번호를 다시 쓰지 않는다.
 * 바뀔 때마다 'tickets'로 스냅샷을, 워크플로우용으로 'ticketEvent'(TicketEvent)를 알린다.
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
    // 새 티켓은 그 열 맨 아래에 놓는다.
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

  /** by: 이 변경을 낸 워크플로우 실행 id(자기 자신을 다시 부르지 않게). */
  patch(id: string, p: TicketPatch, by?: string): TicketsSnapshot {
    const t = this.ticket(id)
    this.checkAssignee(p.assigneeId)
    // 순서 없이 열만 바꾸면 새 열 맨 아래로 놓는다(옛 열의 order를 끌고 가지 않는다).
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

  /** 팀원이 지워지면 그 팀원의 티켓을 미배정으로 돌린다. */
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
      throw new TeamBadInput(`모르는 팀원: ${id}`)
    }
  }

  private ticket(id: string): Ticket {
    const t = this.tickets.find((x) => x.id === id)
    if (!t) throw new TeamNotFound('티켓', id)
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
