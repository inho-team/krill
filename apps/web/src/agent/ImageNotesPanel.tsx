import type { RefObject } from 'react'
import { CloseIcon } from '../theme/icons.js'
import type { Note, Mark } from './image-notes.js'
import { useI18n } from '../i18n/index.js'

export type Edit = { index: number; text: string; mark: Mark }
type PanelProps = {
  inset: number
  height: number
  notes: Note[]
  offset: number
  canUndo: boolean
  saving: boolean
  edit: Edit | undefined
  editor: RefObject<HTMLTextAreaElement | null>
  confirm: boolean
  restore: () => void
  clear: () => void
  hide: () => void
  select: (index: number) => void
  remove: (index: number) => void
  setEdit: (edit: Edit) => void
  cancelEdit: () => void
  saveEdit: () => void
}
export function ImageNotesPanel({
  inset,
  height,
  notes,
  offset,
  canUndo,
  saving,
  edit,
  editor,
  confirm,
  restore,
  clear,
  hide,
  select,
  remove,
  setEdit,
  cancelEdit,
  saveEdit,
}: PanelProps) {
  const { t } = useI18n()
  return (
    <aside style={{ marginTop: inset, maxHeight: height - inset || undefined }}>
      <header>
        <strong>{t('notes.title')}</strong>
        <span>{notes.length}</span>
        {canUndo && (
          <button type="button" onClick={() => restore()} disabled={saving || !!edit}>
            {t('notes.undo')}
          </button>
        )}
        {!!notes.length && (
          <button type="button" disabled={saving || !!edit} onClick={clear}>
            {t('notes.clear')}
          </button>
        )}
        <button type="button" aria-label={t('notes.hide')} onClick={hide}>
          <CloseIcon size={14} />
        </button>
      </header>
      <div className="media-rows">
        {!notes.length && !edit && <p>{t('notes.tip')}</p>}
        {notes.map((n, i) => (
          <div key={n.number} className="media-row">
            <b>{n.number}</b>
            <button type="button" disabled={saving} onClick={() => select(i)}>
              {n.text}
            </button>
            <button
              type="button"
              disabled={saving}
              aria-label={t('notes.remove', { number: n.number })}
              onClick={() => remove(i)}
            >
              {t('notes.delete')}
            </button>
          </div>
        ))}
        {edit && (
          <div className="media-edit">
            <label>
              <b>{edit.index + offset + 1}</b>
              {t(edit.index === notes.length ? 'notes.new' : 'notes.edit', { number: edit.index + offset + 1 })}
              <textarea
                ref={editor}
                rows={3}
                value={edit.text}
                maxLength={2000}
                placeholder={t('notes.placeholder')}
                onChange={(e) => setEdit({ ...edit, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                    e.preventDefault()
                    saveEdit()
                  }
                }}
              />
            </label>
            {confirm && <p role="alert">{t('notes.unsaved')}</p>}
            <div>
              <button type="button" onClick={cancelEdit}>
                {t('notes.discard')}
              </button>
              <button type="button" disabled={!edit.text.trim()} onClick={saveEdit}>
                {t(edit.index === notes.length ? 'notes.add' : 'notes.save')}
              </button>
            </div>
          </div>
        )}
      </div>
      <footer>
        {(notes.length > 0 || edit) && <span>{t('notes.tip')}</span>}
        {t('notes.hint')}
      </footer>
    </aside>
  )
}
