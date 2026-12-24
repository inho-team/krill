import {
  TICKET_STATUSES,
  sortTickets,
  ticketKey,
  ticketNote,
  type AgentSummary,
  type Member,
  type Ticket,
  type TicketStatus,
} from '@pitter/protocol'
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Avatar } from '../chrome/AgentsPanel.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon, PlusIcon } from '../theme/icons.js'
import { STATUS_DOT, assigneeOf } from './tags.js'

type Props = {
  tickets: Ticket[]
  members: Member[]
  agents: Record<string, AgentSummary[]>
  /** 카드를 열(status)의 order 자리로 옮긴다. */
  onMove(id: string, status: TicketStatus, order: number): void
  onOpen(id: string): void
  onNew(status: TicketStatus): void
  onClose(): void
}

/** 데스크톱 칸반 보드(시안 4.7절). 카드를 끌어 열이나 다른 카드 위에 놓으면 옮긴다. */
export function KanbanDialog({ tickets, members, agents, onMove, onOpen, onNew, onClose }: Props) {
  const { t } = useI18n()
  const [needOnly, setNeedOnly] = useState(false)
  const [over, setOver] = useState<TicketStatus>()
  // jsdom·브라우저 모두에서 쓰도록 끌고 있는 카드는 상태로 기억한다.
  const dragging = useRef<string | undefined>(undefined)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const shown = needOnly ? tickets.filter((k) => ticketNote(k, members, agents) === 'need') : tickets
  /** before 카드 바로 위, 없으면 열 맨 아래. */
  const drop = (status: TicketStatus, before?: Ticket) => {
    const id = dragging.current
    dragging.current = undefined
    setOver(undefined)
    if (!id || before?.id === id) return
    const col = sortTickets(tickets.filter((k) => k.status === status && k.id !== id))
    let order: number
    if (before) {
      const i = col.findIndex((k) => k.id === before.id)
      const prev = col[i - 1]
      order = prev ? (prev.order + before.order) / 2 : before.order - 1
    } else order = Math.max(-1, ...col.map((k) => k.order)) + 1
    const cur = tickets.find((k) => k.id === id)
    if (cur && cur.status === status && cur.order === order) return
    onMove(id, status, order)
  }
  const pill = (on: boolean) =>
    ({
      height: 28,
      padding: '0 10px',
      borderRadius: 999,
      fontSize: 12,
      background: on ? 'var(--active)' : 'transparent',
      border: on ? '1px solid transparent' : '1px solid var(--line2)',
      color: on ? 'var(--text)' : 'var(--text4)',
    }) as const
  const square = {
    width: 32,
    height: 32,
    borderRadius: 8,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  } as const

  return (
    <div
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 40,
        background: 'rgba(0,0,0,.5)',
        padding: 32,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('kanban.title')}
        style={{
          width: '100%',
          height: '100%',
          maxWidth: 1180,
          maxHeight: 780,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          borderRadius: 14,
          background: 'var(--panel)',
          border: '1px solid var(--line3)',
          boxShadow: '0 24px 60px rgba(0,0,0,.45)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '14px 20px',
            borderBottom: '1px solid var(--line)',
          }}
        >
          <span style={{ fontSize: 16, fontWeight: 600 }}>{t('kanban.title')}</span>
          <span aria-hidden="true" style={{ width: 1, height: 18, background: 'var(--line2)', margin: '0 4px' }} />
          <button aria-pressed={!needOnly} onClick={() => setNeedOnly(false)} style={pill(!needOnly)}>
            {t('kanban.all')}
          </button>
          <button aria-pressed={needOnly} onClick={() => setNeedOnly(true)} style={pill(needOnly)}>
            {t('team.status.need')}
          </button>
          <span style={{ flex: 1 }} />
          <button
            aria-label={t('ticket.new')}
            title={t('ticket.new')}
            onClick={() => onNew('todo')}
            style={{ ...square, border: '1px solid var(--line2)' }}
          >
            <PlusIcon size={15} />
          </button>
          <button aria-label={t('mobile.close')} onClick={onClose} style={{ ...square, color: 'var(--muted)' }}>
            <CloseIcon size={14} />
          </button>
        </div>
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(240px, 1fr))',
            gap: 14,
            padding: '16px 20px',
            alignItems: 'start',
          }}
        >
          {TICKET_STATUSES.map((status) => {
            const col = sortTickets(shown.filter((k) => k.status === status))
            return (
              <div
                key={status}
                role="group"
                aria-label={t(`ticket.status.${status}`)}
                data-column={status}
                onDragOver={(e) => {
                  e.preventDefault()
                  setOver(status)
                }}
                onDragLeave={() => setOver((o) => (o === status ? undefined : o))}
                onDrop={(e) => {
                  e.preventDefault()
                  drop(status)
                }}
                style={{
                  padding: 10,
                  borderRadius: 12,
                  background: 'var(--bg)',
                  border: `1px solid ${over === status ? 'var(--accent)' : 'var(--line)'}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '2px 4px 4px' }}>
                  <span
                    aria-hidden="true"
                    style={{ width: 8, height: 8, borderRadius: '50%', background: STATUS_DOT[status] }}
                  />
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{t(`ticket.status.${status}`)}</span>
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>{col.length}</span>
                </div>
                {col.map((k) => (
                  <Card
                    key={k.id}
                    k={k}
                    members={members}
                    agents={agents}
                    onOpen={() => onOpen(k.id)}
                    onDragStart={(e) => {
                      dragging.current = k.id
                      e.dataTransfer?.setData('text/plain', k.id)
                    }}
                    onDrop={() => drop(status, k)}
                  />
                ))}
                <button
                  onClick={() => onNew(status)}
                  style={{
                    height: 32,
                    borderRadius: 8,
                    border: '1px dashed var(--line2)',
                    fontSize: 12,
                    color: 'var(--muted)',
                  }}
                >
                  {t('kanban.addCard')}
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export function Card(p: {
  k: Ticket
  members: Member[]
  agents: Record<string, AgentSummary[]>
  onOpen(): void
  onDragStart?(e: DragEvent): void
  onDrop?(): void
  /** 모바일은 태그 알약도 보인다(시안 5.10절). */
  tag?: ReactNode
  big?: boolean
}) {
  const { t } = useI18n()
  const { k } = p
  const m = assigneeOf(k, p.members)
  const note = ticketNote(k, p.members, p.agents)
  return (
    <button
      data-ticket={k.id}
      draggable={!!p.onDragStart}
      onDragStart={p.onDragStart}
      onDragOver={p.onDrop ? (e) => e.preventDefault() : undefined}
      onDrop={
        p.onDrop
          ? (e) => {
              e.preventDefault()
              e.stopPropagation()
              p.onDrop!()
            }
          : undefined
      }
      onClick={p.onOpen}
      style={{
        padding: 12,
        borderRadius: p.big ? 12 : 10,
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        textAlign: 'left',
        cursor: 'pointer',
      }}
    >
      <span style={{ fontSize: p.big ? 14 : 13, lineHeight: 1.45, color: 'var(--text)' }}>{k.title}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: p.big ? 12 : 11, color: 'var(--muted)' }}>
        <span className="mono">{ticketKey(k)}</span>
        {p.tag}
        {note && <span style={{ color: 'var(--redtext)' }}>{note === 'need' ? t('team.status.need') : note}</span>}
      </span>
      <span
        style={{
          width: '100%',
          paddingTop: 8,
          borderTop: '1px solid var(--line)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: p.big ? 13 : 12,
          color: 'var(--text4)',
        }}
      >
        {m ? (
          <Avatar m={m} size={p.big ? 20 : 18} font={p.big ? 11 : 10} />
        ) : (
          <span
            aria-hidden="true"
            style={{
              width: p.big ? 20 : 18,
              height: p.big ? 20 : 18,
              borderRadius: 5,
              background: 'var(--taggray)',
              color: 'var(--muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 10,
              fontWeight: 700,
            }}
          >
            –
          </span>
        )}
        {m?.name ?? t('ticket.unassigned')}
      </span>
    </button>
  )
}
