import { lazy, Suspense, useEffect, useState } from 'react'
import { contentOf, unsaved } from '../api/drafts.js'
import { usePitter, type PitterStore, type RemoteFileTab } from '../api/store.js'
import '../connections/connections.css'
import { SaveProblem } from '../git/SaveProblem.js'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useFailureText } from './failure.js'
import './files.css'

const CodeEditor = lazy(() => import('../git/CodeEditor.js'))

/** A text file on a saved server. Ignores the auto-save setting so it never writes to the server by itself. */
export function RemoteFileView({ store, tab }: { store: PitterStore; tab: RemoteFileTab }) {
  const { t } = useI18n()
  const failure = useFailureText()
  const { connectionId, path } = tab
  const draft = usePitter(store, (s) => s.drafts[tab.id])
  const server = usePitter(store, (s) => s.ssh.connections.find((c) => c.id === connectionId))
  const { patch, settings } = usePitterSettings()
  const [error, setError] = useState<string>()
  const [turn, setTurn] = useState(0)
  const opened = !!draft
  useEffect(() => {
    // Keeps typed text even when a window width change redraws it.
    if (opened) return
    let live = true
    store
      .withFiles(connectionId, (files) => files.read(connectionId, path))
      .then(
        (f) => live && store.editFile(tab.id, contentOf(f)),
        (e: unknown) => live && setError(failure(e)),
      )
    return () => void (live = false)
  }, [store, tab.id, connectionId, path, opened, turn, failure])

  return (
    <div className="rf" data-remote-file={path}>
      <header className="rf-head rf-file">
        <div className="rf-title">
          {server?.production && <span className="cn-prod">{t('ssh.productionShort')}</span>}
          <span className="rf-server">{server?.name}</span>
          <span className="mono rf-name" title={path}>
            {path}
          </span>
          {draft && unsaved(draft) && <span className="rf-about">{t('file.unsaved')}</span>}
        </div>
        {draft && (
          <button
            className="rf-button"
            data-primary
            disabled={!!draft.saving || !!draft.conflict || !unsaved(draft)}
            onClick={() => void store.saveDraft(tab.id)}
          >
            {t(draft.saving ? 'file.saving' : 'file.save')}
          </button>
        )}
      </header>
      {!draft &&
        (error ? (
          <div role="alert" className="rf-error">
            <span>{error}</span>
            <button
              onClick={() => {
                setError(undefined)
                setTurn(turn + 1)
              }}
            >
              {t('rf.again')}
            </button>
          </div>
        ) : (
          <div className="rf-empty">{t('rf.loading')}</div>
        ))}
      {draft && (
        <>
          <SaveProblem
            draft={draft}
            remote
            onDisk={(disk) => store.editFile(tab.id, disk)}
            onMine={() => void store.saveDraft(tab.id, true)}
          />
          <Suspense fallback={<div className="rf-empty">{t('file.opening')}</div>}>
            <CodeEditor
              key={draft.rev}
              rich={false}
              path={path}
              text={draft.text}
              lineBreak={draft.lineBreak}
              beforeFormat={undefined}
              label={t('file.editor', { name: tab.title })}
              onChange={(text) => store.typeDraft(tab.id, text)}
              onMarkdown={undefined}
              onWrap={() => void patch({ editorWordWrap: !settings.editorWordWrap })}
              onClipboardError={() => store.notify(new Error(t('settings.clipboardError')))}
              onSave={() => void store.saveDraft(tab.id)}
            />
          </Suspense>
        </>
      )}
    </div>
  )
}
