import type { AgentQueue, QueueAction, QueuedMessage } from '@pitter/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import type { QueueOutcome } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ArrowUpIcon, CloseIcon, MoreIcon, PencilIcon } from '../theme/icons.js'

/** 접었을 때 보이는 메시지 수. */
const FOLDED = 3
const stateOf = (m: QueuedMessage) => `${m.version}/${m.state}/${m.held}`

type Edit = { id: string; version: string; was: string; text: string; saving: boolean }

/** 에이전트가 일하는 동안 기기가 맡아 둔 메시지. 보낸 순서대로 입력창 위에 쌓는다. */
export function QueueList({
  queue,
  mobile,
  disabled,
  visible = (text) => text,
  onAction,
  onNote,
}: {
  queue: AgentQueue
  mobile: boolean
  /** 기기나 서버와 끊겨 다룰 수 없다. */
  disabled: boolean
  /** 글 앞에 붙은, 사람이 쓰지 않은 부분을 뺀다. */
  visible?(text: string): string
  onAction(action: QueueAction): Promise<QueueOutcome>
  /** 입력창에 알린다. text가 있으면 고치던 글을 입력창으로 옮긴다. */
  onNote(note: string, text?: string): void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState<string>()
  const [edit, setEdit] = useState<Edit>()
  /** 누른 메시지와 그때의 상태. 기기가 받아도 목록에서 바뀔 때까지 기다린다. */
  const [pressed, setPressed] = useState<Record<string, string>>({})
  const [unknown, setUnknown] = useState<string>()
  const [resuming, setResuming] = useState(false)
  const { messages, paused } = queue

  if (!paused && resuming) setResuming(false)
  // 고치는 사이 메시지가 전달되면 쓰던 글을 버리지 않는다. 저장 중이면 그 결과를 보고 정한다.
  useEffect(() => {
    if (!edit || edit.saving || messages.some((m) => m.id === edit.id)) return
    // 입력창에 넘기는 일과 함께 끝내야 같은 글을 두 번 넘기지 않는다.
    // oxlint-disable-next-line react/set-state-in-effect
    setEdit(undefined)
    if (edit.text !== edit.was) onNote(t('queue.orphan'), edit.text)
  }, [edit, messages, onNote, t])

  if (!messages.length) return null

  const press = async (m: QueuedMessage, op: 'send' | 'remove') => {
    setMenu(undefined)
    setUnknown(undefined)
    setPressed((p) => ({ ...p, [m.id]: stateOf(m) }))
    const got = await onAction({ op, messageId: m.id })
    if (got === 'done') return
    setPressed((p) => ({ ...p, [m.id]: '' }))
    if (got === 'unknown') setUnknown(m.id)
    if (got === 'gone') onNote(t('queue.gone'))
  }
  const save = async (m: QueuedMessage, e: Edit) => {
    const shown = visible(m.text)
    const text = e.text.trim()
    // 결과를 모르던 저장이 실제로는 된 경우도 여기서 끝난다.
    if (text === shown) return setEdit(undefined)
    setUnknown(undefined)
    setEdit({ ...e, saving: true })
    const hidden = m.text.slice(0, m.text.length - shown.length)
    const got = await onAction({ op: 'edit', messageId: e.id, version: e.version, text: hidden + text })
    if (got === 'unknown' || got === 'failed') {
      setEdit({ ...e, saving: false })
      if (got === 'unknown') setUnknown(e.id)
      return
    }
    setEdit(undefined)
    if (got !== 'done') onNote(t('queue.orphan'), text)
  }
  const resume = async () => {
    setUnknown(undefined)
    setResuming(true)
    const got = await onAction({ op: 'resume' })
    if (got === 'done') return
    setResuming(false)
    if (got === 'unknown') onNote(t('queue.unknown'))
  }

  const more = messages.length - FOLDED
  const shown = messages.filter((m, i) => open || i < FOLDED || m.id === edit?.id)
  const small = { fontSize: 12, lineHeight: 1.45, color: 'var(--muted)' } as const
  return (
    <section
      data-queue
      aria-label={t('queue.title', { n: messages.length })}
      style={{ padding: '4px 16px 0', maxWidth: 768, width: '100%', margin: '0 auto', boxSizing: 'border-box' }}
    >
      <div style={{ ...small, display: 'flex', alignItems: 'center', gap: 8, padding: '0 5px 4px' }}>
        <span style={{ flex: 1, minWidth: 0 }}>
          {t('queue.title', { n: messages.length })}
          {paused && ` · ${t('queue.paused')}`}
        </span>
        {paused && (
          <Action mobile={mobile} primary disabled={disabled || resuming} onClick={() => void resume()}>
            {t('queue.resume')}
          </Action>
        )}
        {more > 0 && (
          <Action mobile={mobile} onClick={() => setOpen(!open)}>
            {open ? t('queue.less') : t('queue.more', { n: more })}
          </Action>
        )}
      </div>
      <ul
        style={{
          listStyle: 'none',
          margin: 0,
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          maxHeight: '36vh',
          overflowY: 'auto',
        }}
      >
        {shown.map((m) => {
          const e = edit?.id === m.id ? edit : undefined
          const waiting = pressed[m.id] === stateOf(m)
          const locked = disabled || waiting
          const actions = (
            <>
              <Action mobile={mobile} disabled={locked} onClick={() => void press(m, 'send')}>
                <ArrowUpIcon size={13} />
                {t('queue.send')}
              </Action>
              {m.editable && (
                <Action
                  mobile={mobile}
                  disabled={locked || !!edit}
                  onClick={() => {
                    const text = visible(m.text)
                    setMenu(undefined)
                    setEdit({ id: m.id, version: m.version, was: text, text, saving: false })
                  }}
                >
                  <PencilIcon size={13} />
                  {t('queue.edit')}
                </Action>
              )}
              <Action mobile={mobile} disabled={locked} onClick={() => void press(m, 'remove')}>
                <CloseIcon size={11} />
                {t('queue.remove')}
              </Action>
            </>
          )
          return (
            <li
              key={m.id}
              data-queued={m.id}
              aria-busy={waiting || e?.saving || undefined}
              style={{
                border: `1px solid ${m.held ? 'var(--amberline)' : 'var(--line2)'}`,
                borderRadius: 10,
                padding: '7px 8px 7px 12px',
                background: 'var(--surface)',
                opacity: waiting ? 0.55 : 1,
                flex: 'none',
              }}
            >
              {e ? (
                <Editor
                  edit={e}
                  mobile={mobile}
                  canSave={!disabled && !e.saving && (!!e.text.trim() || !!m.files?.length)}
                  onChange={(text) => setEdit({ ...e, text })}
                  onSave={() => void save(m, e)}
                  onCancel={() => setEdit(undefined)}
                />
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                    <span
                      style={{
                        display: '-webkit-box',
                        WebkitBoxOrient: 'vertical',
                        WebkitLineClamp: 2,
                        overflow: 'hidden',
                        color: 'var(--text)',
                      }}
                    >
                      {visible(m.text)}
                    </span>
                    {m.files && <span style={small}>{m.files.join(', ')}</span>}
                  </div>
                  {mobile ? (
                    <button
                      aria-label={t('queue.actions')}
                      aria-expanded={menu === m.id}
                      disabled={locked}
                      onClick={() => setMenu(menu === m.id ? undefined : m.id)}
                      style={{ width: 44, height: 44, flex: 'none', display: 'grid', placeItems: 'center' }}
                    >
                      <MoreIcon size={18} />
                    </button>
                  ) : (
                    <div style={{ display: 'flex', flex: 'none' }}>{actions}</div>
                  )}
                </div>
              )}
              {mobile && !e && menu === m.id && <div style={{ display: 'flex', flexWrap: 'wrap' }}>{actions}</div>}
              {(m.state === 'returned' || m.held) && (
                <div style={small}>{t(m.state === 'returned' ? 'queue.returned' : 'queue.held')}</div>
              )}
              {unknown === m.id && (
                <div role="alert" style={{ ...small, color: 'var(--redtext)' }}>
                  {t('queue.unknown')}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Editor(p: {
  edit: Edit
  mobile: boolean
  canSave: boolean
  onChange(text: string): void
  onSave(): void
  onCancel(): void
}) {
  const { t } = useI18n()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <textarea
        autoFocus
        rows={2}
        aria-label={t('queue.edit')}
        className="question-text"
        value={p.edit.text}
        readOnly={p.edit.saving}
        // iOS는 16px보다 작은 칸을 누르면 화면을 키운다.
        style={{ fontSize: p.mobile ? 16 : 13 }}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Escape' && !p.edit.saving) p.onCancel()
          if (e.key !== 'Enter' || e.shiftKey) return
          e.preventDefault()
          if (p.canSave) p.onSave()
        }}
      />
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4 }}>
        <Action mobile={p.mobile} disabled={p.edit.saving} onClick={p.onCancel}>
          {t('queue.cancel')}
        </Action>
        <Action mobile={p.mobile} primary disabled={!p.canSave} onClick={p.onSave}>
          {t('queue.save')}
        </Action>
      </div>
    </div>
  )
}

function Action(p: { mobile: boolean; primary?: boolean; disabled?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      disabled={p.disabled}
      onClick={p.onClick}
      style={{
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 5,
        height: p.mobile ? 44 : 26,
        padding: p.mobile ? '0 12px' : '0 8px',
        borderRadius: 7,
        fontSize: p.mobile ? 13.5 : 12,
        whiteSpace: 'nowrap',
        color: p.primary ? '#1b1c1f' : 'var(--text4)',
        background: p.primary ? 'var(--accent)' : 'transparent',
        opacity: p.disabled ? 0.45 : 1,
      }}
    >
      {p.children}
    </button>
  )
}
