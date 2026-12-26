import {
  sortTickets,
  ticketKey,
  type AgentSummary,
  type BrowserSpaceView,
  type Member,
  type Ticket,
} from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { GlobeIcon } from '../theme/icons.js'
import { spacesOf } from './TicketSpaces.js'
import { LIST_ORDER, TagPill, assigneeDot, assigneeOf } from './tags.js'

type Props = {
  tickets: Ticket[]
  members: Member[]
  agents: Record<string, AgentSummary[]>
  /** Agent browser spaces. Marks tickets that have one. */
  spaces?: BrowserSpaceView[]
  onOpen(id: string): void
}

/** The Tickets tab in the right panel (mockup section 4.0.5): groups by status → ticket rows (two-line title, key, tags, assignee). */
export function TicketsPanel({ tickets, members, agents, spaces = [], onOpen }: Props) {
  const { t } = useI18n()
  if (tickets.length === 0)
    return (
      <div style={{ padding: 24, textAlign: 'center', color: 'var(--muted)' }}>
        <span className="lbl">{t('ticket.empty')}</span>
      </div>
    )
  return (
    <div style={{ padding: '8px 12px 24px' }}>
      {LIST_ORDER.map((status) => {
        const list = sortTickets(tickets.filter((x) => x.status === status))
        if (list.length === 0) return null
        return (
          <section key={status}>
            <h3 style={{ margin: 0, padding: '16px 10px 8px', fontSize: 11.5, fontWeight: 600, color: 'var(--muted)' }}>
              {t(`ticket.status.${status}`)} <span style={{ fontWeight: 400 }}>{list.length}</span>
            </h3>
            {list.map((k) => {
              const m = assigneeOf(k, members)
              return (
                <button
                  key={k.id}
                  className="row"
                  data-ticket={k.id}
                  onClick={() => onOpen(k.id)}
                  style={{
                    width: '100%',
                    padding: '12px 10px',
                    borderRadius: 8,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 9,
                    textAlign: 'left',
                  }}
                >
                  <span
                    style={{
                      fontSize: 13,
                      lineHeight: 1.5,
                      color: 'var(--text)',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {k.title}
                  </span>
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 11,
                      color: 'var(--muted)',
                      width: '100%',
                    }}
                  >
                    <span className="mono">{ticketKey(k)}</span>
                    <TagPill tag={k.tag} />
                    {spacesOf(k, spaces).length > 0 && (
                      <span title={t('space.group')} style={{ flex: 'none', display: 'flex' }}>
                        <GlobeIcon size={13} />
                      </span>
                    )}
                    <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span
                        aria-hidden="true"
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          flex: 'none',
                          background: assigneeDot(m, agents),
                        }}
                      />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {m?.name ?? t('ticket.unassigned')}
                      </span>
                    </span>
                  </span>
                </button>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
