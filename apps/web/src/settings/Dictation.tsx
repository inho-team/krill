import type { SpeechSetup } from '@pitter/protocol'
import { useState, useEffect } from 'react'
import { VoiceModels } from '../voice/VoiceSetup.js'
import { useI18n } from '../i18n/index.js'
import type { PitterClient } from '../api/client.js'

export function Dictation({ id, speech }: { id: string; speech: PitterClient['speech'] }) {
  const { lang, t } = useI18n()
  const [setup, update] = useState<SpeechSetup>()
  const [error, fail] = useState('')
  useEffect(() => {
    if (setup || error) return
    let live = true
    speech.setup(id, lang).then(
      (s) => live && update(s),
      (e) => live && fail(String(e)),
    )
    return () => {
      live = false
    }
  }, [id, lang, speech, setup, error])
  if (error)
    return (
      <div role="alert">
        {error}{' '}
        <button
          onClick={() => {
            update(undefined)
            fail('')
          }}
        >
          {t('compare.retry')}
        </button>
      </div>
    )
  if (!setup) return <span role="status">{t('hostPrefs.loading')}</span>
  return (
    <section className="prefs-list">
      <VoiceModels speech={speech} hostId={id} setup={setup} lang={lang} onChange={update} onError={fail} />
    </section>
  )
}
