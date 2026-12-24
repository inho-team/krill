import {
  TICKET_STATUSES,
  sortTickets,
  type AgentSummary,
  type Member,
  type Ticket,
  type TicketStatus,
} from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { Card } from '../ticket/KanbanDialog.js'
import { STATUS_DOT, TagPill } from '../ticket/tags.js'

/** 모바일 칸반 보드(시안 5.10절): 전체 화면, 폭 300 열을 가로로 넘긴다. 카드를 누르면 티켓 시트. */
export function BoardScreen(p: {
  tickets: Ticket[]
  members: Member[]
  agents: Record<string, AgentSummary[]>
  onOpen(id: string): void
  onNew(status: TicketStatus): void
  onClose(): void
}) {
  const { t } = useI18n()
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('kanban.title')}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 35,
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '16px 8px 8px 20px' }}>
        <h1 style={{ margin: 0, flex: 1, fontSize: 20, fontWeight: 600 }}>{t('kanban.title')}</h1>
        <button
          aria-label={t('mobile.close')}
          onClick={p.onClose}
          style={{
            width: 44,
            height: 44,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text3)',
          }}
        >
          <CloseIcon size={18} />
        </button>
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          gap: 10,
          padding: '6px 20px 20px',
          overflowX: 'auto',
          scrollSnapType: 'x mandatory',
        }}
      >
        {TICKET_STATUSES.map((status) => {
          const col = sortTickets(p.tickets.filter((k) => k.status === status))
          return (
            <div
              key={status}
              role="group"
              aria-label={t(`ticket.status.${status}`)}
              style={{
                width: 300,
                flex: 'none',
                scrollSnapAlign: 'start',
                padding: 10,
                borderRadius: 14,
                background: 'var(--panel)',
                border: '1px solid var(--line)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                overflowY: 'auto',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '2px 4px 4px' }}>
                <span
                  aria-hidden="true"
                  style={{ width: 8, height: 8, borderRadius: '50%', background: STATUS_DOT[status] }}
                />
                <span style={{ fontSize: 14, fontWeight: 600 }}>{t(`ticket.status.${status}`)}</span>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>{col.length}</span>
              </div>
              {col.map((k) => (
                <Card
                  key={k.id}
                  k={k}
                  members={p.members}
                  agents={p.agents}
                  big
                  tag={<TagPill tag={k.tag} />}
                  onOpen={() => p.onOpen(k.id)}
                />
              ))}
              <button
                onClick={() => p.onNew(status)}
                style={{
                  minHeight: 44,
                  borderRadius: 10,
                  border: '1px dashed var(--line2)',
                  fontSize: 13,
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
  )
}
