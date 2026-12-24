import { Schedule } from '../schedule/Schedule.js'
import { sortTickets, ticketKey, type Ticket, type TicketStatus } from '@pitter/protocol'
import { useState } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { GearIcon, CalendarIcon, KanbanIcon } from '../theme/icons.js'
import { LIST_ORDER, TagPill, assigneeDot, assigneeOf } from '../ticket/tags.js'
import { BoardScreen } from './BoardScreen.js'
import { IconButton } from './parts.js'
import { BottomTabs, type MobileTab } from './SpacesScreen.js'
import { TicketSheet } from './TicketSheet.js'

type Props = {
  store: PitterStore
  /** 팀원에게 시켜 세션 화면으로 간다. */
  onOpen(): void
  onSettings(): void
  onTab(tab: MobileTab): void
}

type Filter = 'all' | 'mine' | 'unassigned'

/** 모바일 Tickets 탭 화면(시안 5.5절): 필터 칩 → 상태 묶음 → 카드. 머리의 칸반 버튼은 Q4 결정. */
export function TicketsScreen({ store, onOpen, onSettings, onTab }: Props) {
  const { t } = useI18n()
  const tickets = usePitter(store, (s) => s.tickets)
  const members = usePitter(store, (s) => s.members)
  const agents = usePitter(store, (s) => s.agents)
  const spaces = usePitter(store, (s) => s.browserSpaces)
  const [filter, setFilter] = useState<Filter>('all')
  const [calendar, setCalendar] = useState(false)
  const [board, setBoard] = useState(false)
  const [sheet, setSheet] = useState<{ id?: string; status?: TicketStatus }>()
  const shown = tickets.filter((k) =>
    filter === 'mine' ? !!assigneeOf(k, members) : filter === 'unassigned' ? !assigneeOf(k, members) : true,
  )
  const start = (id: string) => {
    const r = store.startTicket(id)
    if (r === 'no-assignee') return store.notify(new Error(t('ticket.noAssignee')))
    if (r === 'no-worktree') return store.notify(new Error(t('menu.noWorktree')))
    if (r === 'busy') return store.notify(new Error(t('ticket.busy')))
    setBoard(false)
    onOpen()
  }
  const open = sheet?.id ? tickets.find((k) => k.id === sheet.id) : undefined
  const chip = (f: Filter, label: string) => (
    <button
      key={f}
      aria-pressed={filter === f}
      onClick={() => setFilter(f)}
      style={{
        padding: '6px 12px',
        borderRadius: 999,
        fontSize: 13,
        background: filter === f ? 'var(--active)' : 'transparent',
        border: filter === f ? '1px solid transparent' : '1px solid var(--line2)',
        color: filter === f ? 'var(--text)' : 'var(--text4)',
      }}
    >
      {label}
    </button>
  )

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '20px 20px 12px' }}>
        <h1 style={{ margin: 0, flex: 1, fontSize: 22, fontWeight: 600 }}>{t('mobile.tickets')}</h1>
        <IconButton label={t('cal.title')} onClick={() => setCalendar(true)}>
          <CalendarIcon size={20} />
        </IconButton>
        <IconButton label={t('ticket.board')} onClick={() => setBoard(true)}>
          <KanbanIcon size={20} />
        </IconButton>
        <IconButton label={t('ticket.new')} onClick={() => setSheet({})}>
          <span style={{ fontSize: 22, lineHeight: 1 }}>+</span>
        </IconButton>
        <IconButton label={t('mobile.settings')} onClick={onSettings}>
          <GearIcon size={19} />
        </IconButton>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 12px 96px' }}>
        <div style={{ display: 'flex', gap: 6, padding: '0 8px 8px' }}>
          {chip('all', t('mobile.filterAll'))}
          {chip('mine', t('mobile.filterMine'))}
          {chip('unassigned', t('mobile.filterUnassigned'))}
        </div>
        {shown.length === 0 && (
          <p style={{ padding: '14px 8px', fontSize: 13, color: 'var(--muted)' }}>{t('ticket.empty')}</p>
        )}
        {LIST_ORDER.map((status) => {
          const list = sortTickets(shown.filter((k) => k.status === status))
          if (list.length === 0) return null
          return (
            <section key={status}>
              <div className="lbl" style={{ padding: '14px 8px 6px' }}>
                {`${t(`ticket.status.${status}`)} · ${list.length}`}
              </div>
              {list.map((k) => (
                <TicketCard key={k.id} k={k} onOpen={() => setSheet({ id: k.id })} store={store} />
              ))}
            </section>
          )
        })}
      </div>
      <BottomTabs active="tickets" onTab={onTab} />
      {calendar && <Schedule store={store} close={() => setCalendar(false)} openTicket={(id) => setSheet({ id })} />}
      {board && (
        <BoardScreen
          tickets={tickets}
          members={members}
          agents={agents}
          onOpen={(id) => setSheet({ id })}
          onNew={(status) => setSheet({ status })}
          onClose={() => setBoard(false)}
        />
      )}
      {sheet && (
        <TicketSheet
          key={sheet.id ?? 'new'}
          {...(open ? { ticket: open } : {})}
          {...(sheet.status ? { status: sheet.status } : {})}
          gone={!!sheet.id && !open}
          members={members}
          spaces={spaces}
          onSpace={(id) => {
            setBoard(false)
            store.openSpace(id)
            onOpen()
          }}
          onSave={(d) => (sheet.id ? store.patchTicket(sheet.id, d) : store.createTicket(d))}
          onDelete={() => (sheet.id ? store.deleteTicket(sheet.id) : Promise.resolve())}
          onStart={() => sheet.id && start(sheet.id)}
          onClose={() => setSheet(undefined)}
        />
      )}
    </div>
  )
}

function TicketCard({ k, onOpen, store }: { k: Ticket; onOpen(): void; store: PitterStore }) {
  const { t } = useI18n()
  const members = usePitter(store, (s) => s.members)
  const agents = usePitter(store, (s) => s.agents)
  const m = assigneeOf(k, members)
  return (
    <button
      data-ticket={k.id}
      aria-label={`${k.title} · ${ticketKey(k)}`}
      onClick={onOpen}
      style={{
        width: '100%',
        padding: 12,
        marginBottom: 6,
        borderRadius: 12,
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        textAlign: 'left',
      }}
    >
      <span style={{ fontSize: 14, lineHeight: 1.45 }}>{k.title}</span>
      <span
        style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--muted)', width: '100%' }}
      >
        <span className="mono">{ticketKey(k)}</span>
        <TagPill tag={k.tag} style={{ padding: '1px 7px' }} />
        <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 5 }}>
          <span
            aria-hidden="true"
            style={{ width: 6, height: 6, borderRadius: '50%', background: assigneeDot(m, agents) }}
          />
          {m?.name ?? t('ticket.unassigned')}
        </span>
      </span>
    </button>
  )
}
