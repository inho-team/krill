import { useState } from 'react'
import { usePitter, type PitterStore, type WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { noteMessage, notesOf } from './notes.js'
import { SendToAgent } from './SendToAgent.js'

/** The number of notes in this worktree, and sending them. Hidden without notes. */
export function NotesBar(p: {
  store: PitterStore
  worktree: WorktreeRef
  touch?: boolean | undefined
  onOpened?: (() => void) | undefined
}) {
  const { t } = useI18n()
  const all = usePitter(p.store, (s) => s.notes)
  const [open, setOpen] = useState(false)
  const notes = notesOf(all, p.worktree)
  const drafts = notes.filter((n) => n.state === 'draft')
  const sent = notes.filter((n) => n.state === 'sent')
  if (!notes.length && !open) return null
  const height = p.touch ? 44 : 32
  return (
    <div
      data-notes-bar
      style={{
        flex: 'none',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 8,
        padding: '6px 6px 6px 12px',
        borderRadius: 8,
        border: '1px solid var(--line2)',
        background: 'var(--surface)',
        fontSize: 12.5,
      }}
    >
      <span style={{ flex: 1, minWidth: 'max-content' }}>
        {drafts.length ? t('note.drafts', { n: drafts.length }) : t('note.allSent', { n: sent.length })}
      </span>
      {sent.length > 0 && (
        <button
          onClick={() => sent.forEach((n) => void p.store.deleteNote(n.id))}
          style={{ height, padding: '0 8px', fontSize: 12.5, color: 'var(--muted)' }}
        >
          {t('note.clearSent', { n: sent.length })}
        </button>
      )}
      {drafts.length > 0 && (
        <button
          onClick={() => setOpen(true)}
          style={{
            height,
            padding: '0 12px',
            borderRadius: 6,
            background: 'var(--accent-fill)',
            color: 'var(--accent-on)',
            fontWeight: 600,
            fontSize: 12.5,
          }}
        >
          {t('note.send')}
        </button>
      )}
      {open && (
        <SendToAgent
          store={p.store}
          worktree={p.worktree}
          title={t('note.sendTitle')}
          initial={noteMessage(t, drafts)}
          notes={drafts}
          onClose={() => setOpen(false)}
          onOpened={p.onOpened}
        />
      )}
    </div>
  )
}
