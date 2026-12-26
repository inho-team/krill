import { useEffect, useRef, useState } from 'react'
import { usePitter, worktreeOf, type Pane, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { MicIcon } from '../theme/icons.js'
import { voiceGesture } from '../voice/gesture.js'
import { inputPreferences } from '../voice/input-preferences.js'
import { useDictation } from '../voice/use-dictation.js'

// Does not pass line breaks or control keys to the terminal.
export function transcriptLine(raw: string) {
  const text = raw.replace(/[\r\n\u2028\u2029]+/gu, ' ').trim()
  return Array.from(text).some((c) => {
    const code = c.charCodeAt(0)
    return code < 32 || (code >= 127 && code <= 159)
  })
    ? null
    : text
}

type Props = { store: PitterStore; pane: Pane; insert(text: string): void }
export function TerminalDictation(props: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const { hostId, terminalId } = props.pane
  const worktreeId = usePitter(props.store, (s) => worktreeOf(s, hostId, terminalId)?.worktreeId)
  const host = usePitter(props.store, (s) => s.hosts.find((h) => h.id === hostId))
  if (!worktreeId || host?.state !== 'connected') return null
  return (
    <>
      <button
        className="quick-trigger"
        style={{ right: 52 }}
        title={t('voice.terminal')}
        aria-label={t('voice.terminal')}
        onClick={() => setOpen(true)}
      >
        <MicIcon size={16} />
      </button>
      {open && (
        <Session key={worktreeId} {...props} host={host.name} worktreeId={worktreeId} close={() => setOpen(false)} />
      )}
    </>
  )
}

function Session({
  store,
  pane,
  host,
  worktreeId,
  insert,
  close,
}: Props & { host: string; worktreeId: string; close(): void }) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, edit] = useState<string>()
  const [error, fail] = useState('')
  const [review] = useState(() => inputPreferences().terminalConfirmBeforeInsert)
  function submit(text: string) {
    const line = transcriptLine(text)
    if (!line || !dialog.current?.open) return
    dialog.current.close()
    close()
    insert(line)
  }
  const voice = useDictation(
    { speech: store.client.speech, hostId: pane.hostId, worktreeId },
    (text, partial) => {
      const line = transcriptLine(text)
      if (
        !review &&
        !partial &&
        line &&
        document.hasFocus() &&
        !document.hidden &&
        !inputPreferences().terminalConfirmBeforeInsert
      )
        submit(line)
      else edit(text)
    },
    fail,
  )
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  function activate(gesture: boolean) {
    fail('')
    if (voice.state === 'recording') void voice.finish()
    else if (voice.state === 'idle') {
      voice.dismissSetup()
      void voice.start(gesture)
    }
  }
  const line = draft === undefined ? '' : transcriptLine(draft)
  const busy = voice.state === 'starting' || voice.state === 'finishing'
  return (
    <dialog
      ref={dialog}
      className="quick-picker quick-editor"
      aria-label={t('voice.terminal')}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={close}
    >
      <strong>{t('voice.terminal')}</strong>
      <p>
        {host} / {pane.title}
      </p>
      {draft !== undefined ? (
        <label>
          {t('voice.transcript')}
          <textarea
            autoFocus
            rows={4}
            style={{ width: '100%', resize: 'vertical' }}
            value={draft}
            onChange={(e) => edit(e.target.value)}
          />
        </label>
      ) : (
        voice.state !== 'idle' && (
          <div role="status">
            {t(
              voice.state === 'starting'
                ? 'voice.starting'
                : voice.state === 'recording'
                  ? 'voice.listening'
                  : 'voice.finishing',
            )}
            <pre>{voice.heard}</pre>
          </div>
        )
      )}
      <p>{t('settings.terminalVoiceHint')}</p>
      {voice.setup && <div role="alert">{t('voice.enableFirst')}</div>}
      {error && <div role="alert">{error}</div>}
      {line === null && <div role="alert">{t('voice.unsafe')}</div>}
      <div className="cleanup-actions">
        <button onClick={close}>{t('settings.quickCancel')}</button>
        {draft !== undefined ? (
          <button disabled={!line} onClick={() => submit(draft)}>
            {t('settings.quickInsert')}
          </button>
        ) : (
          <button style={{ touchAction: 'none' }} disabled={busy} {...voiceGesture(voice, activate)}>
            {t(voice.state === 'recording' ? 'voice.stop' : 'agent.voice')}
          </button>
        )}
      </div>
    </dialog>
  )
}
