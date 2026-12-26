import type { ReviewNote } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { UI_FONT } from '../theme/fonts.js'
import { ghostBtn, input, primaryBtn } from '../team/DialogFrame.js'
import { lineLabel, type NoteSpot } from './notes.js'

/** Stays within the visible width even when a wide diff is scrolled sideways. */
const card = {
  position: 'sticky',
  left: 0,
  width: 'min(640px, 100cqw)',
  boxSizing: 'border-box',
  padding: '8px 16px',
  fontFamily: UI_FONT,
  whiteSpace: 'normal',
} as const
const inner = {
  padding: 12,
  borderRadius: 8,
  border: '1px solid var(--line2)',
  background: 'var(--surface)',
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
} as const
const link = { minHeight: 32, padding: '0 8px', fontSize: 12.5, color: 'var(--text3)' } as const

const reveal = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })

/** The field for writing a note. If it cannot be saved, the text stays. */
export function NoteEditor(p: {
  spot: Pick<NoteSpot, 'side' | 'startLine' | 'endLine'>
  text: string
  onText(text: string): void
  onSave(text: string): Promise<boolean>
  onCancel(): void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const ready = !busy && !!p.text.trim()
  const save = () => {
    if (!ready) return
    setBusy(true)
    void p.onSave(p.text.trim()).then((ok) => {
      setBusy(false)
      if (ok) p.onCancel()
    })
  }
  return (
    <div ref={reveal} style={card}>
      <div style={inner}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
          {t('note.at', { lines: lineLabel(t, p.spot) })}
          <textarea
            autoFocus
            rows={3}
            maxLength={8000}
            placeholder={t('note.hint')}
            value={p.text}
            onChange={(e) => p.onText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save()
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) p.onCancel()
            }}
            style={{
              ...input,
              height: 'auto',
              padding: '8px 12px',
              lineHeight: 1.5,
              fontFamily: 'inherit',
              fontSize: 16,
              resize: 'vertical',
            }}
          />
        </label>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={p.onCancel} style={ghostBtn}>
            {t('member.cancel')}
          </button>
          <button disabled={!ready} onClick={save} style={{ ...primaryBtn, opacity: ready ? 1 : 0.5 }}>
            {t('note.save')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** One existing note. moved means that line's code differs in the current diff. */
export function NoteCard(p: {
  note: ReviewNote
  moved?: boolean
  onEdit(text: string): Promise<boolean>
  onDelete(): void
}) {
  const { t } = useI18n()
  const [text, setText] = useState<string>()
  if (text !== undefined)
    return (
      <NoteEditor spot={p.note} text={text} onText={setText} onSave={p.onEdit} onCancel={() => setText(undefined)} />
    )
  return (
    <div style={card} data-note={p.note.id}>
      <div style={{ ...inner, fontSize: 13, lineHeight: 1.5 }}>
        <div style={{ display: 'flex', gap: 8, fontSize: 11.5, color: 'var(--muted)' }}>
          <span>{lineLabel(t, p.note)}</span>
          {p.note.state === 'sent' && <span style={{ color: 'var(--green)' }}>{t('note.sent')}</span>}
        </div>
        {p.moved && (
          <>
            <div style={{ fontSize: 12, color: 'var(--hash)' }}>{t('note.moved')}</div>
            <pre
              className="mono"
              style={{ margin: 0, maxHeight: 120, overflow: 'auto', fontSize: 11.5, color: 'var(--text3)' }}
            >
              {p.note.excerpt}
            </pre>
          </>
        )}
        <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{p.note.text}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button onClick={() => setText(p.note.text)} style={link}>
            {t('note.edit')}
          </button>
          <button onClick={p.onDelete} style={{ ...link, color: 'var(--redtext)' }}>
            {t('note.delete')}
          </button>
        </div>
      </div>
    </div>
  )
}
