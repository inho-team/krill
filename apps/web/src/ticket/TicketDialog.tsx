import {
  TICKET_STATUSES,
  ticketKey,
  type BrowserSpaceView,
  type Member,
  type Ticket,
  type TicketStatus,
} from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { DialogFrame, fieldLabel, ghostBtn, input, primaryBtn } from '../team/DialogFrame.js'
import { KNOWN_TAGS } from './tags.js'
import { TicketSpaces } from './TicketSpaces.js'

export type TicketDraft = {
  title: string
  body: string
  tag: string
  assigneeId: string | null
  status: TicketStatus
  link: string
}

type Props = {
  ticket?: Ticket
  /** 새 티켓의 처음 상태(칸반 열의 + Add card). */
  status?: TicketStatus
  members: Member[]
  onSave(d: TicketDraft): Promise<void>
  onDelete(): Promise<void>
  /** 담당 팀원에게 시킨다(저장한 뒤 부른다). */
  onStart(): void
  onClose(): void
  /** 연 티켓이 다른 화면에서 지워졌다(입력은 남기고 저장만 막는다). */
  gone?: boolean
  /** 에이전트의 브라우저 공간. 이 티켓의 것만 보인다. */
  spaces?: BrowserSpaceView[]
  onSpace?(id: string): void
}

export const draftOf = (k: Ticket | undefined, status: TicketStatus = 'todo'): TicketDraft => ({
  title: k?.title ?? '',
  body: k?.body ?? '',
  tag: k?.tag ?? '',
  assigneeId: k?.assigneeId ?? null,
  status: k?.status ?? status,
  link: k?.link ?? '',
})

/** 창을 연 뒤 다른 곳에서 바뀐 티켓에, 여기서 고친 항목만 얹는다. 고친 것이 없으면 undefined. */
export function editsOver(now: TicketDraft, opened: TicketDraft, edited: TicketDraft): TicketDraft | undefined {
  const keys = (Object.keys(opened) as (keyof TicketDraft)[]).filter((k) => edited[k] !== opened[k])
  return keys.length ? { ...now, ...Object.fromEntries(keys.map((k) => [k, edited[k]])) } : undefined
}

/** 티켓 대화상자(시안에 없어 만든 것): 제목·설명·태그·담당·상태·링크, Start with 팀원, 두 번 눌러 삭제. */
export function TicketDialog({
  ticket,
  status,
  members,
  onSave,
  onDelete,
  onStart,
  onClose,
  gone,
  spaces,
  onSpace,
}: Props) {
  const { t } = useI18n()
  const [opened] = useState(() => draftOf(ticket, status))
  const [d, setD] = useState<TicketDraft>(opened)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const assignee = members.find((m) => m.id === d.assigneeId)
  const clean = { ...d, title: d.title.trim(), tag: d.tag.trim(), link: d.link.trim() }
  const run = (p: () => Promise<void>, after: () => void) => {
    setBusy(true)
    p().then(after, () => setBusy(false))
  }
  /** 고친 글이 있으면 저장한 뒤 공간을 연다. 저장할 수 없으면 그대로 둔다. */
  const openSpace = (id: string) => {
    const go = () => {
      onSpace?.(id)
      onClose()
    }
    const next = editsOver(draftOf(ticket), opened, clean)
    if (!next) return go()
    if (!busy && clean.title && !gone) run(() => onSave(next), go)
  }
  const field = (label: string, el: ReactNode) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={fieldLabel}>{label}</span>
      {el}
    </label>
  )
  return (
    <DialogFrame
      title={ticket ? ticketKey(ticket) : gone ? t('ticket.goneTitle') : t('ticket.new')}
      maxWidth={560}
      zIndex={44}
      onClose={onClose}
      footer={
        <>
          {ticket &&
            (confirm ? (
              <button
                onClick={() => run(onDelete, onClose)}
                style={{ ...ghostBtn, color: 'var(--redtext)', borderColor: 'var(--redtext)' }}
              >
                {t('ticket.deleteConfirm', { key: ticketKey(ticket) })}
              </button>
            ) : (
              <button onClick={() => setConfirm(true)} style={{ ...ghostBtn, color: 'var(--redtext)' }}>
                {t('ticket.delete')}
              </button>
            ))}
          <span style={{ flex: 1 }} />
          {ticket && assignee && (
            <button
              disabled={busy || !clean.title || gone}
              onClick={() =>
                run(
                  () => onSave(clean),
                  () => {
                    onStart()
                    onClose()
                  },
                )
              }
              style={ghostBtn}
            >
              {t('ticket.startWith', { name: assignee.name })}
            </button>
          )}
          <button onClick={onClose} style={ghostBtn}>
            {t('member.cancel')}
          </button>
          <button
            disabled={busy || !clean.title || gone}
            onClick={() => run(() => onSave(clean), onClose)}
            style={{ ...primaryBtn, opacity: busy || !clean.title || gone ? 0.5 : 1 }}
          >
            {ticket || gone ? t('member.save') : t('ticket.create')}
          </button>
        </>
      }
    >
      <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {gone && <p style={{ margin: 0, fontSize: 13, color: 'var(--redtext)' }}>{t('ticket.gone')}</p>}
        {field(
          t('ticket.title'),
          <input
            autoFocus
            maxLength={200}
            value={d.title}
            onChange={(e) => setD({ ...d, title: e.target.value })}
            style={input}
          />,
        )}
        {field(
          t('ticket.body'),
          <textarea
            maxLength={8000}
            rows={6}
            value={d.body}
            onChange={(e) => setD({ ...d, body: e.target.value })}
            style={{ ...input, height: 'auto', padding: '8px 12px', lineHeight: 1.5, resize: 'vertical' }}
          />,
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          {field(
            t('ticket.tag'),
            <>
              <input
                list="krill-ticket-tags"
                maxLength={24}
                value={d.tag}
                onChange={(e) => setD({ ...d, tag: e.target.value })}
                style={input}
              />
              <datalist id="krill-ticket-tags">
                {KNOWN_TAGS.map((x) => (
                  <option key={x} value={x} />
                ))}
              </datalist>
            </>,
          )}
          {field(
            t('ticket.assignee'),
            <select
              value={d.assigneeId ?? ''}
              onChange={(e) => setD({ ...d, assigneeId: e.target.value || null })}
              style={input}
            >
              <option value="">{t('ticket.unassigned')}</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>,
          )}
          {field(
            t('ticket.statusLabel'),
            <select
              value={d.status}
              onChange={(e) => setD({ ...d, status: e.target.value as TicketStatus })}
              style={input}
            >
              {TICKET_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`ticket.status.${s}`)}
                </option>
              ))}
            </select>,
          )}
          {field(
            t('ticket.link'),
            <input
              maxLength={200}
              placeholder="PR #52"
              value={d.link}
              onChange={(e) => setD({ ...d, link: e.target.value })}
              style={input}
            />,
          )}
        </div>
        {ticket && <TicketSpaces ticket={ticket} spaces={spaces ?? []} onOpen={openSpace} />}
      </div>
    </DialogFrame>
  )
}
