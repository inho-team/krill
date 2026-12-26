import {
  TICKET_STATUSES,
  ticketKey,
  type BrowserSpaceView,
  type Member,
  type Ticket,
  type TicketStatus,
} from '@pitter/protocol'
import { useState } from 'react'
import { Avatar } from '../chrome/AgentsPanel.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../team/DialogFrame.js'
import { TextArea, TextInput } from '../theme/field.js'
import { Select, Suggest } from '../theme/pick.js'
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
  return (
    <DialogFrame
      title={ticket ? ticketKey(ticket) : gone ? t('ticket.goneTitle') : t('ticket.new')}
      maxWidth={560}
      zIndex={44}
      onClose={onClose}
      {...(gone ? { alert: t('ticket.gone') } : {})}
      footer={
        <>
          {ticket &&
            (confirm ? (
              <button
                className="ui-btn danger"
                onClick={() => run(onDelete, onClose)}
                style={{ borderColor: 'var(--redtext)' }}
              >
                {t('ticket.deleteConfirm', { key: ticketKey(ticket) })}
              </button>
            ) : (
              <button className="ui-btn danger" onClick={() => setConfirm(true)}>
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
              className="ui-btn"
            >
              {t('ticket.startWith', { name: assignee.name })}
            </button>
          )}
          <button onClick={onClose} className="ui-btn">
            {t('member.cancel')}
          </button>
          <button
            disabled={busy || !clean.title || gone}
            onClick={() => run(() => onSave(clean), onClose)}
            className="ui-btn primary"
          >
            {ticket || gone ? t('member.save') : t('ticket.create')}
          </button>
        </>
      }
    >
      <div className="ui-form">
        <TextInput
          autoFocus
          label={t('ticket.title')}
          maxLength={200}
          value={d.title}
          onChange={(title) => setD({ ...d, title })}
        />
        <TextArea
          label={t('ticket.body')}
          maxLength={8000}
          rows={6}
          value={d.body}
          onChange={(body) => setD({ ...d, body })}
        />
        <div className="ui-pair">
          <Select<TicketStatus>
            label={t('ticket.statusLabel')}
            value={d.status}
            onChange={(status) => setD({ ...d, status })}
            options={TICKET_STATUSES.map((s) => ({ value: s, label: t(`ticket.status.${s}`) }))}
          />
          <Select
            label={t('ticket.assignee')}
            value={d.assigneeId ?? ''}
            onChange={(id) => setD({ ...d, assigneeId: id || null })}
            options={[
              { value: '', label: t('ticket.unassigned') },
              ...members.map((m) => ({
                value: m.id,
                label: m.name,
                sub: m.role,
                icon: <Avatar m={m} size={20} font={10} />,
              })),
            ]}
          />
          <Suggest
            label={t('ticket.tag')}
            maxLength={24}
            value={d.tag}
            options={KNOWN_TAGS}
            onChange={(tag) => setD({ ...d, tag })}
          />
          <TextInput
            label={t('ticket.link')}
            maxLength={200}
            placeholder="PR #52"
            value={d.link}
            onChange={(link) => setD({ ...d, link })}
          />
        </div>
        {ticket && <TicketSpaces ticket={ticket} spaces={spaces ?? []} onOpen={openSpace} />}
      </div>
    </DialogFrame>
  )
}
