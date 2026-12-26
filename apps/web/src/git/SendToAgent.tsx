import type { ReviewNote } from '@pitter/protocol'
import { useState } from 'react'
import { engineOf } from '../agent/EngineMark.js'
import { ApiFailure } from '../api/client.js'
import { usePitter, type PitterStore, type WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame, fieldLabel, ghostBtn, input, primaryBtn } from '../team/DialogFrame.js'

const NONE: never[] = []

/** Sends text to a chat in that worktree or to a new agent. Shows the exact text and lets it be edited. */
export function SendToAgent({
  store,
  worktree,
  title,
  initial,
  notes = NONE,
  onClose,
  onOpened,
}: {
  store: PitterStore
  worktree: WorktreeRef
  title: string
  initial: string
  /** The notes included in this text. They become sent notes once the device accepts it. */
  notes?: ReviewNote[]
  onClose(): void
  /** After opening the conversation (phones go to the session screen). */
  onOpened?: (() => void) | undefined
}) {
  const { t } = useI18n()
  const { hostId, worktreeId } = worktree
  const sessions = usePitter(store, (s) => s.agents[hostId] ?? NONE)
  const available = usePitter(store, (s) => s.agentsAvailable[hostId] ?? NONE)
  // An agent running in a terminal is not a chat.
  const chats = sessions
    .filter((s) => s.worktreeId === worktreeId && !s.terminalId)
    .toSorted((a, b) => b.updatedAt - a.updatedAt)
  const options = [
    ...chats.map((s) => ({ key: `s:${s.sessionId}`, label: `${s.title} · ${engineOf(s.agent).name}` })),
    ...available.map((a) => ({ key: `a:${a}`, label: t('send.new', { agent: engineOf(a).name }) })),
  ]
  const [picked, setPicked] = useState<string>()
  const [text, setText] = useState(initial)
  const [state, setState] = useState<{ at: 'edit' | 'busy' } | { at: 'sent'; sessionId: string }>({ at: 'edit' })
  const [failed, setFailed] = useState<string>()
  // If the chosen chat closes, does not silently switch to another.
  const to = options.find((o) => o.key === (picked ?? options[0]?.key))
  const ready = state.at === 'edit' && !!to && !!text.trim()
  const send = () => {
    if (!to || !ready) return
    setState({ at: 'busy' })
    setFailed(undefined)
    const id = to.key.slice(2)
    store.client
      .sendToAgent(hostId, {
        worktree: worktreeId,
        to: to.key.startsWith('s:') ? { sessionId: id } : { agent: id },
        text: text.trim(),
        notes: notes.map((n) => ({ id: n.id, text: n.text })),
      })
      .then(
        ({ sessionId }) => setState({ at: 'sent', sessionId }),
        (e: unknown) => {
          const unknown = !(e instanceof ApiFailure) || e.error.code === 'outcome_unknown'
          setFailed(unknown ? t('send.unknown') : t('send.failed', { message: e.message }))
          setState({ at: 'edit' })
        },
      )
  }

  if (state.at === 'sent')
    return (
      <DialogFrame
        title={title}
        maxWidth={620}
        zIndex={44}
        onClose={onClose}
        footer={
          <>
            <button onClick={onClose} style={ghostBtn}>
              {t('pick.close')}
            </button>
            <button
              autoFocus
              onClick={() => {
                onClose()
                store.attachAgent(hostId, state.sessionId)
                onOpened?.()
              }}
              style={primaryBtn}
            >
              {t('pick.open')}
            </button>
          </>
        }
      >
        <p role="status" style={{ margin: 0, padding: 20, fontSize: 14 }}>
          {t('pick.sent')}
        </p>
      </DialogFrame>
    )
  return (
    <DialogFrame
      title={title}
      maxWidth={620}
      zIndex={44}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} style={ghostBtn}>
            {t('member.cancel')}
          </button>
          <button disabled={!ready} onClick={send} style={{ ...primaryBtn, opacity: ready ? 1 : 0.5 }}>
            {t(state.at === 'busy' ? 'send.busy' : 'pick.send')}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 20 }}>
        {options.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--redtext)' }}>{t('send.none')}</p>
        ) : (
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={fieldLabel}>{t('send.to')}</span>
            <select
              value={to?.key ?? ''}
              onChange={(e) => setPicked(e.target.value)}
              style={{ ...input, fontSize: 16 }}
            >
              {!to && <option value="">{t('pick.choose')}</option>}
              {options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={fieldLabel}>{t('send.text')}</span>
          <textarea
            className="mono"
            rows={14}
            value={text}
            onChange={(e) => setText(e.target.value)}
            style={{ ...input, height: 'auto', padding: '8px 12px', lineHeight: 1.5, fontSize: 13, resize: 'vertical' }}
          />
        </label>
        {failed && (
          <p role="alert" style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--redtext)' }}>
            {failed}
          </p>
        )}
      </div>
    </DialogFrame>
  )
}
