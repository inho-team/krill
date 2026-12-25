import type { QuickCommand } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { usePitter, type PitterStore, type Pane } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { TerminalIcon } from '../theme/icons.js'

type Props = { store: PitterStore; pane: Pane; send(text: string): void }
export function terminalInput(text: string, enter: boolean) {
  const line = /[\r\n]/.test(text)
    ? text
        .split(/\r\n?|\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .join('; ')
    : text
  if (!line.trim() || Array.from(line).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return null
  return line + (enter ? '\r' : '')
}
export function QuickLauncher(props: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        className="quick-trigger"
        title={t('settings.quickOpen')}
        aria-label={t('settings.quickOpen')}
        onClick={() => setOpen(true)}
      >
        <TerminalIcon size={16} />
      </button>
      {open && <Picker {...props} close={() => setOpen(false)} />}
    </>
  )
}
function Picker({ pane, store, send, close }: Props & { close(): void }) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const { hostId, terminalId } = pane
  const [items, setItems] = useState<QuickCommand[]>()
  const [error, fail] = useState('')
  const [choice, choose] = useState<QuickCommand>()
  const [query, search] = useState('')
  const repo = usePitter(store, (s) =>
    s.trees[hostId]?.find((r) => r.worktrees.some((w) => w.terminals.some((a) => a.id === terminalId))),
  )
  const worktree = repo?.worktrees.find((w) => w.terminals.some((a) => a.id === terminalId))
  const available = usePitter(store, (s) => s.agentsAvailable[hostId])
  const host = usePitter(store, (s) => s.hosts.find((h) => h.id === hostId))
  useEffect(() => {
    const el = dialog.current!
    let live = true
    el.showModal()
    store.client.settings.quick(hostId).then(
      (lib) => live && setItems(lib.items),
      (e) => live && fail(String(e)),
    )
    return () => {
      live = false
      el.close()
    }
  }, [store, hostId])
  const visible = items?.filter(
    (c) =>
      c.label &&
      c.text.trim() &&
      (!c.projectId || c.projectId === repo?.id) &&
      [c.label, c.text].some((s) => s.toLowerCase().includes(query.trim().toLowerCase())),
  )
  const input = choice?.kind === 'terminal' ? terminalInput(choice.text, choice.enter) : null
  const canSend =
    choice &&
    visible?.includes(choice) &&
    host?.state === 'connected' &&
    (choice.kind === 'agent' ? worktree && available?.includes(choice.agent) : input !== null)
  const [copied, mark] = useState(false)
  function submit() {
    if (!choice || !canSend) return
    dialog.current?.close()
    close()
    if (choice.kind === 'terminal' && input) send(input)
    if (choice.kind === 'agent' && worktree) {
      const tab = store.startAgent({ hostId, worktreeId: worktree.id }, choice.agent)
      void store.sendAgent(tab, choice.text)
    }
  }
  const commandStep = () => (
    <>
      {!choice ? (
        <>
          <input
            autoFocus
            type="search"
            placeholder={t('settings.quickSearch')}
            aria-label={t('settings.quickSearch')}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {!items && !error && <p role="status">{t('hostPrefs.loading')}</p>}
          {visible?.length === 0 && <p>{t('settings.quickNone')}</p>}
          {visible?.map((c) => (
            <button className="quick-choice" key={c.id} onClick={() => choose(c)}>
              {c.label}
              <small>{c.kind === 'agent' ? c.agent : t('settings.quickShell')}</small>
            </button>
          ))}
        </>
      ) : (
        <>
          <strong>{choice.label}</strong>
          <p>{choice.kind === 'agent' ? choice.agent : t('settings.quickTarget')}</p>
          <pre>{input?.replace(/\r$/, '') ?? choice.text}</pre>
          {choice.kind === 'terminal' && input === null && <p role="alert">{t('settings.quickUnsafe')}</p>}
          <div className="cleanup-actions">
            {choice.kind === 'agent' && (
              <button
                onClick={() =>
                  void navigator.clipboard.writeText(choice.text).then(
                    () => mark(true),
                    () => fail(t('settings.clipboardError')),
                  )
                }
              >
                {t(copied ? 'settings.quickCopied' : 'settings.quickCopy')}
              </button>
            )}
            <button disabled={!canSend} onClick={submit}>
              {t(
                choice.kind === 'agent'
                  ? 'settings.quickStart'
                  : choice.enter
                    ? 'settings.quickRun'
                    : 'settings.quickInsert',
              )}
            </button>
            <button
              onClick={() => {
                choose(undefined)
                mark(false)
              }}
            >
              {t('settings.quickBack')}
            </button>
          </div>
        </>
      )}
    </>
  )
  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={t('settings.quick')}
      className="quick-picker quick-editor"
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <strong>{t('settings.quick')}</strong>
      <p>{[host?.name, repo?.name, worktree?.displayName, pane.title].filter(Boolean).join(' / ')}</p>
      {error && <div role="alert">{error}</div>}
      {commandStep()}
      <div className="cleanup-actions">
        <button onClick={close}>{t('settings.quickCancel')}</button>
      </div>
    </dialog>
  )
}
