import { PausedOperation, type ConflictFix, type GitAction } from '@pitter/protocol'
import { useState, type CSSProperties } from 'react'
import { ApiFailure } from '../api/client.js'
import { unsaved } from '../api/drafts.js'
import type { PitterStore, WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Button, CloseButton, Frame } from '../worktree/Frame.js'
import { SendToAgent } from './SendToAgent.js'
import type { GitView } from './useGit.js'

/** Why it was not resolved right away: conflict markers remain, it could not be checked, or the editor's text is unsaved. */
type Held = { path: string; why: 'markers' | 'unchecked' | 'unsaved' }

/** Resolves work stopped by a conflict: choose per file, continue when all are resolved, or abort. */
export function ConflictBar(p: {
  store: PitterStore
  worktree: WorktreeRef
  git: GitView
  /** Sends a Git panel action. The panel shows the result row too. */
  run(action: GitAction): Promise<unknown>
  busy: boolean
  touch?: boolean | undefined
  onOpened?: (() => void) | undefined
}) {
  const { t } = useI18n()
  const { store, worktree, git, touch = false } = p
  const { hostId, worktreeId } = worktree
  const [held, setHeld] = useState<Held>()
  const [error, setError] = useState<string>()
  const [working, setWorking] = useState(false)
  const [aborting, setAborting] = useState(false)
  const [sending, setSending] = useState(false)
  const { status } = git
  const paused = PausedOperation.safeParse(status?.operation)
  if (!status || !paused.success) return null
  const operation = paused.data
  const files = [...new Map(status.changes.flatMap((c) => (c.conflict ? [[c.path, c.conflict] as const] : [])))]
  const busy = p.busy || working

  const fix = async (path: string, how: ConflictFix, force = false) => {
    setError(undefined)
    setHeld(undefined)
    const { tabs, drafts } = store.get()
    const open = tabs.filter(
      (x) => x.kind === 'file' && x.hostId === hostId && x.worktreeId === worktreeId && x.path === path,
    )
    if (how === 'resolved' && open.some((x) => unsaved(drafts[x.id]))) return setHeld({ path, why: 'unsaved' })
    setWorking(true)
    try {
      const r = await store.client.git.resolve(hostId, { worktree: worktreeId, path, fix: how, force })
      if (r.state !== 'resolved') setHeld({ path, why: r.state })
    } catch (e) {
      const known = e instanceof ApiFailure && e.error.code !== 'outcome_unknown'
      setError(known ? e.message : t('conflict.unknown'))
    } finally {
      git.refresh()
      setWorking(false)
    }
  }
  /** Opens the first conflict in the editor. Leaves any text being written as is. */
  const open = async (path: string) => {
    setHeld(undefined)
    try {
      const file = await store.client.files.read(hostId, worktreeId, path)
      const at = file.content.split('\n').findIndex((l) => l.startsWith('<<<<<<<'))
      const id = store.openFile(worktree, path, undefined, at + 1 || 1)
      if (!store.get().drafts[id]) store.editFile(id, file)
      p.onOpened?.()
    } catch (e) {
      store.notify(e)
    }
  }

  const button: CSSProperties = {
    flex: 'none',
    height: touch ? 44 : 28,
    padding: '0 10px',
    borderRadius: 6,
    border: '1px solid var(--line2)',
    fontSize: 12,
    color: 'var(--text)',
  }
  const note = { fontSize: 12, lineHeight: 1.5, overflowWrap: 'anywhere' } as const
  return (
    <section
      aria-label={t(`conflict.title.${operation}`)}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: 12,
        borderRadius: 8,
        border: '1px solid var(--amberline)',
        background: 'var(--surface)',
        minWidth: 0,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <b style={{ fontSize: 13, fontWeight: 600 }}>{t(`conflict.title.${operation}`)}</b>
        <span style={{ ...note, color: 'var(--muted)' }}>
          {files.length ? t('conflict.left', { n: files.length }) : t('conflict.clear')}
        </span>
      </div>
      {files.map(([path, fixes]) => (
        <div key={path} data-conflict={path} style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
          <span className="mono" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
            {path}
          </span>
          {!fixes.length && <span style={{ ...note, color: 'var(--muted)' }}>{t('conflict.elsewhere')}</span>}
          {fixes.includes('delete') && (
            <span style={{ ...note, color: 'var(--muted)' }}>
              {t(fixes.includes('keep') ? 'conflict.oneDeleted' : 'conflict.bothDeleted')}
            </span>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {(fixes.includes('resolved') || fixes.includes('keep')) && (
              <button style={button} onClick={() => void open(path)}>
                {t('conflict.open')}
              </button>
            )}
            {fixes.map((how) => (
              <button key={how} style={button} disabled={busy} onClick={() => void fix(path, how)}>
                {t(`conflict.fix.${how}`)}
              </button>
            ))}
          </div>
          {held?.path === path && (
            <div role="alert" style={{ ...note, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span style={{ flex: '1 1 200px', color: 'var(--redtext)' }}>{t(`conflict.held.${held.why}`)}</span>
              {held.why !== 'unsaved' && (
                <button style={button} disabled={busy} onClick={() => void fix(path, 'resolved', true)}>
                  {t('conflict.anyway')}
                </button>
              )}
            </div>
          )}
        </div>
      ))}
      {error && (
        <span role="alert" style={{ ...note, color: 'var(--redtext)' }}>
          {error}
        </span>
      )}
      {status.run === null && <span style={{ ...note, color: 'var(--muted)' }}>{t('conflict.noAbort')}</span>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <button
          disabled={busy || files.length > 0}
          onClick={() => void p.run({ op: 'continue', operation, head: status.head, run: status.run ?? null })}
          style={{
            ...button,
            border: 0,
            background: 'var(--accent-fill)',
            color: 'var(--accent-on)',
            fontWeight: 600,
            opacity: busy || files.length ? 0.45 : 1,
          }}
        >
          {t('conflict.continue')}
        </button>
        {files.length > 0 && (
          <button style={button} onClick={() => setSending(true)}>
            {t('conflict.send')}
          </button>
        )}
        <button
          style={{ ...button, color: 'var(--redtext)' }}
          disabled={busy || status.run === null}
          onClick={() => setAborting(true)}
        >
          {t('conflict.abort')}
        </button>
      </div>
      {aborting && (
        <Frame
          title={t(`conflict.abortTitle.${operation}`)}
          phone={touch}
          onClose={() => setAborting(false)}
          footer={
            <>
              <CloseButton phone={touch} autoFocus onClose={() => setAborting(false)} />
              <Button
                phone={touch}
                kind="danger"
                onClick={() => {
                  setAborting(false)
                  void p.run({ op: 'abort', operation, ...(status.run ? { run: status.run } : {}) })
                }}
              >
                {t('conflict.abort')}
              </Button>
            </>
          }
        >
          <span style={{ fontSize: 13.5, lineHeight: 1.5 }}>{t('conflict.abortBody')}</span>
        </Frame>
      )}
      {sending && (
        <SendToAgent
          store={store}
          worktree={worktree}
          title={t('conflict.send')}
          initial={t('conflict.prompt', { op: operation, files: files.map(([path]) => `- ${path}`).join('\n') })}
          onClose={() => setSending(false)}
          onOpened={p.onOpened}
        />
      )}
    </section>
  )
}
