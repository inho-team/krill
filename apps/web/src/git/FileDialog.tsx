import { FilePath } from '@pitter/protocol'
import { useState } from 'react'
import { ApiFailure } from '../api/client.js'
import { isUnder, usePitter, type PitterStore, type WorktreeRef } from '../api/store.js'
import { unsaved } from '../api/drafts.js'
import { useI18n } from '../i18n/index.js'
import { Button, CloseButton, fieldOf, Frame } from '../worktree/Frame.js'

/** The action. For new, path is the folder to create in ('' at the top); otherwise it is the selected item. */
export type FileTask = { op: 'new' | 'rename' | 'delete'; path: string; folder: boolean }

/** Creates, renames or deletes a file. Never overwrites an existing name. */
export function FileDialog(p: {
  store: PitterStore
  worktree: WorktreeRef
  task: FileTask
  /** Rereads the file list after the change (also when the result is unknown). */
  onChanged(created?: string): void
  stillSelected?(): boolean
  onClose(): void
}) {
  const { t } = useI18n()
  const { store, worktree } = p
  const { hostId, worktreeId } = worktree
  const { op, path, folder } = p.task
  const name = path.split('/').at(-1)!
  const [typed, setTyped] = useState(op === 'new' ? path && `${path}/` : op === 'rename' ? path : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const lost = usePitter(
    store,
    (s) =>
      s.tabs.filter(
        (x) =>
          x.kind === 'file' &&
          x.hostId === hostId &&
          x.worktreeId === worktreeId &&
          isUnder(x.path, path) &&
          unsaved(s.drafts[x.id]),
      ).length,
  )
  const to = FilePath.safeParse(typed.trim())
  const ready =
    !busy && (op === 'delete' ? !folder || typed.trim() === name : to.success && (op === 'new' || to.data !== path))

  const run = async () => {
    if (!ready) return
    if (p.stillSelected && !p.stillSelected()) return p.onClose()
    const { files } = store.client
    const at = { worktree: worktreeId }
    setBusy(true)
    setError(undefined)
    try {
      if (op === 'delete') {
        await files.remove(hostId, { ...at, path, folder })
        store.closeRemoved(worktree, path)
      } else if (to.success) {
        const r =
          op === 'new'
            ? await files.create(hostId, { ...at, path: to.data })
            : await files.rename(hostId, { ...at, from: path, to: to.data })
        if (r.state === 'exists') return setError(t('files.exists', { path: to.data }))
        if (op === 'rename') store.moveFiles(worktree, path, to.data)
        // Opens an empty file in the editor so it can be written right away.
        else {
          if (p.stillSelected && !p.stillSelected()) return
          const id = store.openFile(worktree, to.data)
          void files.read(hostId, worktreeId, to.data).then((f) => store.editFile(id, f), store.notify)
        }
      }
      p.onChanged(op === 'new' && to.success ? to.data : undefined)
      p.onClose()
    } catch (e) {
      p.onChanged()
      const known = e instanceof ApiFailure && e.error.code !== 'outcome_unknown'
      setError(known ? e.message : t('files.unknown'))
    } finally {
      setBusy(false)
    }
  }

  const label = t(op === 'delete' ? 'files.typeName' : 'files.path', { name })
  return (
    <Frame
      title={t(op === 'new' ? 'files.new' : op === 'rename' ? 'files.rename' : 'files.delete')}
      phone={false}
      onClose={p.onClose}
      footer={
        <>
          <CloseButton phone={false} autoFocus={op === 'delete' && !folder} onClose={p.onClose} />
          <Button
            phone={false}
            kind={op === 'delete' ? 'danger' : 'primary'}
            disabled={!ready}
            onClick={() => void run()}
          >
            {t(op === 'new' ? 'files.create' : op === 'rename' ? 'files.move' : 'files.remove')}
          </Button>
        </>
      }
    >
      {op === 'delete' && (
        <>
          <span className="mono" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>
            {path}
          </span>
          <span style={{ ...line, color: 'var(--redtext)' }}>
            {t(folder ? 'files.deleteFolder' : 'files.deleteFile')}
          </span>
          {lost > 0 && <span style={line}>{t('files.unsavedKept', { n: lost })}</span>}
        </>
      )}
      {error && (
        <span role="alert" style={{ ...line, color: 'var(--redtext)', overflowWrap: 'anywhere' }}>
          {error}
        </span>
      )}
      {(op !== 'delete' || folder) && (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ ...line, overflowWrap: 'anywhere' }}>{label}</span>
          <input
            autoFocus
            className="mono"
            value={typed}
            disabled={busy}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            onFocus={(e) => {
              // When renaming, selects only the name, without the folder and extension.
              const end = e.target.value.length
              const dot = folder ? -1 : name.lastIndexOf('.')
              if (op === 'rename')
                e.target.setSelectionRange(end - name.length, dot > 0 ? end - name.length + dot : end)
            }}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void run()}
            style={fieldOf(false)}
          />
          {op !== 'delete' && (
            <span style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--muted)' }}>
              {t(op === 'new' ? 'files.newHint' : 'files.renameHint')}
            </span>
          )}
        </label>
      )}
    </Frame>
  )
}

const line = { fontSize: 13.5, lineHeight: 1.5 } as const
