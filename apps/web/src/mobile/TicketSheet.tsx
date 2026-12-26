import {
  TICKET_STATUSES,
  ticketKey,
  type BrowserSpaceView,
  type Member,
  type Ticket,
  type TicketStatus,
} from '@pitter/protocol'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { fieldLabel } from '../team/DialogFrame.js'
import { draftOf, editsOver, type TicketDraft } from '../ticket/TicketDialog.js'
import { TicketSpaces } from '../ticket/TicketSpaces.js'
import { Sheet } from './NewTabSheet.js'

const field: CSSProperties = {
  height: 44,
  padding: '0 12px',
  borderRadius: 10,
  border: '1px solid var(--line2)',
  background: 'var(--bg)',
  color: 'var(--text)',
  fontSize: 15,
  width: '100%',
  boxSizing: 'border-box',
}
const btn = (primary: boolean): CSSProperties => ({
  flex: 1,
  height: 48,
  borderRadius: 12,
  fontSize: 15,
  fontWeight: 600,
  border: primary ? 'none' : '1px solid var(--line2)',
  background: primary ? 'var(--accent-fill)' : 'transparent',
  color: primary ? 'var(--accent-on)' : 'var(--text)',
})

/** The mobile ticket sheet (not in the mockup, so designed here). Same fields as the desktop dialog; status is a four-part segment. */
export function TicketSheet(p: {
  ticket?: Ticket
  status?: TicketStatus
  members: Member[]
  onSave(d: TicketDraft): Promise<void>
  onDelete(): Promise<void>
  onStart(): void
  onClose(): void
  /** The open ticket was deleted on another screen (keeps the input and only blocks saving). */
  gone?: boolean
  /** Agent browser spaces. Shows only those of this ticket. */
  spaces?: BrowserSpaceView[]
  onSpace?(id: string): void
}) {
  const { t } = useI18n()
  const [opened] = useState(() => draftOf(p.ticket, p.status))
  const [d, setD] = useState<TicketDraft>(opened)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const clean = { ...d, title: d.title.trim(), tag: d.tag.trim(), link: d.link.trim() }
  const assignee = p.members.find((m) => m.id === d.assigneeId)
  const run = (fn: () => Promise<void>, after: () => void) => {
    setBusy(true)
    fn().then(after, () => setBusy(false))
  }
  /** If there are edits, saves them before opening the space. If they cannot be saved, stays as is. */
  const openSpace = (id: string) => {
    const go = () => {
      p.onSpace?.(id)
      p.onClose()
    }
    const next = editsOver(draftOf(p.ticket), opened, clean)
    if (!next) return go()
    if (!busy && clean.title && !p.gone) run(() => p.onSave(next), go)
  }
  const row = (label: string, el: ReactNode) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={fieldLabel}>{label}</span>
      {el}
    </label>
  )
  return (
    <Sheet
      title={p.ticket ? ticketKey(p.ticket) : p.gone ? t('ticket.goneTitle') : t('ticket.new')}
      onClose={p.onClose}
      zIndex={40}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '0 8px' }}>
        {p.gone && <p style={{ margin: 0, fontSize: 14, color: 'var(--redtext)' }}>{t('ticket.gone')}</p>}
        {row(
          t('ticket.title'),
          <input
            maxLength={200}
            value={d.title}
            onChange={(e) => setD({ ...d, title: e.target.value })}
            style={field}
          />,
        )}
        {row(
          t('ticket.body'),
          <textarea
            maxLength={8000}
            rows={4}
            value={d.body}
            onChange={(e) => setD({ ...d, body: e.target.value })}
            style={{ ...field, height: 'auto', padding: '10px 12px', lineHeight: 1.5 }}
          />,
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={fieldLabel}>{t('ticket.statusLabel')}</span>
          <div
            role="group"
            aria-label={t('ticket.statusLabel')}
            style={{
              display: 'flex',
              gap: 4,
              padding: 3,
              borderRadius: 10,
              background: 'var(--bg)',
              border: '1px solid var(--line2)',
            }}
          >
            {TICKET_STATUSES.map((s) => (
              <button
                key={s}
                aria-pressed={d.status === s}
                onClick={() => setD({ ...d, status: s })}
                style={{
                  flex: 1,
                  height: 38,
                  borderRadius: 8,
                  fontSize: 13,
                  background: d.status === s ? 'var(--active)' : 'transparent',
                  color: d.status === s ? 'var(--text)' : 'var(--text4)',
                }}
              >
                {t(`ticket.status.${s}`)}
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {row(
            t('ticket.tag'),
            <input maxLength={24} value={d.tag} onChange={(e) => setD({ ...d, tag: e.target.value })} style={field} />,
          )}
          {row(
            t('ticket.assignee'),
            <select
              value={d.assigneeId ?? ''}
              onChange={(e) => setD({ ...d, assigneeId: e.target.value || null })}
              style={field}
            >
              <option value="">{t('ticket.unassigned')}</option>
              {p.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>,
          )}
        </div>
        {p.ticket && <TicketSpaces ticket={p.ticket} spaces={p.spaces ?? []} onOpen={openSpace} />}
        {p.ticket && assignee && (
          <button
            disabled={busy || !clean.title || p.gone}
            onClick={() =>
              run(
                () => p.onSave(clean),
                () => {
                  p.onStart()
                  p.onClose()
                },
              )
            }
            style={{ ...btn(false), flex: 'none' }}
          >
            {t('ticket.startWith', { name: assignee.name })}
          </button>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={p.onClose} style={btn(false)}>
            {t('member.cancel')}
          </button>
          <button
            disabled={busy || !clean.title || p.gone}
            onClick={() => run(() => p.onSave(clean), p.onClose)}
            style={{ ...btn(true), opacity: busy || !clean.title || p.gone ? 0.5 : 1 }}
          >
            {p.ticket || p.gone ? t('member.save') : t('ticket.create')}
          </button>
        </div>
        {p.ticket && (
          <button
            onClick={() => (confirm ? run(p.onDelete, p.onClose) : setConfirm(true))}
            style={{ height: 40, fontSize: 14, color: 'var(--redtext)' }}
          >
            {confirm ? t('ticket.deleteConfirm', { key: ticketKey(p.ticket) }) : t('ticket.delete')}
          </button>
        )}
      </div>
    </Sheet>
  )
}
