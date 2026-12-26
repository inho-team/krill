import { useMemo, useState, type ReactNode } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { MicIcon } from '../theme/icons.js'
import { useDictation } from '../voice/use-dictation.js'
import { VoiceSetup } from '../voice/VoiceSetup.js'
import { BarButton } from './AddressBar.js'

/** Dictates into the input field selected on the page in this pane. This computer's orca turns the speech into text. */
export function usePageVoice(
  store: PitterStore,
  pageId: string | undefined,
  on: boolean,
): { button: ReactNode; below: ReactNode } {
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const insert = window.pitter?.browser?.insertText
  const host = hosts.find((h) => h.isLocal && h.state === 'connected') ?? hosts.find((h) => h.state === 'connected')
  /** Text for which no target field was found. Kept so it need not be spoken again. */
  const [left, setLeft] = useState('')
  const put = (text: string) => {
    if (!pageId || !insert) return setLeft(text)
    void insert(pageId, text).then(
      (ok) => setLeft(ok ? '' : text),
      () => setLeft(text),
    )
  }
  const { speech } = store.client
  const hostId = host?.id ?? ''
  const source = useMemo(() => ({ speech, hostId }), [speech, hostId])
  const voice = useDictation(source, put, (message) => store.notify(new Error(message)))
  if (!insert || !host || (!on && voice.state === 'idle')) return { button: null, below: null }
  const recording = voice.state === 'recording'
  return {
    button: (
      <span className="browser-pop" onMouseDown={(e) => e.stopPropagation()}>
        <BarButton
          label={t(recording ? 'voice.stop' : 'agent.voice')}
          disabled={voice.state === 'starting' || voice.state === 'finishing'}
          pressed={voice.state !== 'idle' || !!voice.setup}
          onClick={() => {
            if (voice.setup) return voice.setSetup(undefined)
            if (recording) return void voice.finish()
            setLeft('')
            void voice.start()
          }}
        >
          <MicIcon size={15} />
        </BarButton>
        {voice.setup && (
          <VoiceSetup
            speech={speech}
            hostId={hostId}
            lang={voice.lang}
            down
            setup={voice.setup}
            onChange={voice.setSetup}
            onError={(message) => store.notify(new Error(message))}
            onDismiss={voice.dismissSetup}
          />
        )}
      </span>
    ),
    below:
      voice.state !== 'idle' ? (
        <div role="status" className="browser-strip">
          <span className={recording ? 'mic-live' : undefined} style={{ flex: 'none' }}>
            {t(`voice.${recording ? 'listening' : voice.state === 'starting' ? 'starting' : 'finishing'}`)}
          </span>
          <span className="browser-clip" style={{ flex: 1, direction: 'rtl', textAlign: 'left' }}>
            <bdi>{voice.heard}</bdi>
          </span>
          <button type="button" className="text" onClick={voice.cancel}>
            {t('browser.ask.cancel')}
          </button>
        </div>
      ) : left ? (
        <div role="status" className="browser-strip">
          <span className="browser-clip" title={left} style={{ flex: 1 }}>
            {t('browser.voice.noField', { text: left })}
          </span>
          <button type="button" className="text" onClick={() => put(left)}>
            {t('browser.voice.put')}
          </button>
          <button type="button" className="text" onClick={() => setLeft('')}>
            {t('browser.popupDismiss')}
          </button>
        </div>
      ) : null,
  }
}
