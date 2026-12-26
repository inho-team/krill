import type { SpeechModel, SpeechSetup } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { popButton, Popover } from '../agent/Popover.js'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { ModelBrowser, size } from './ModelBrowser.js'

/** Sets up dictation. It changes the device's orca settings and downloads a large file, so it runs only when the user chooses to. */
export function VoiceSetup({
  speech,
  hostId,
  lang,
  setup,
  onChange,
  onError,
  onDismiss,
  down = false,
}: {
  speech: PitterClient['speech']
  hostId: string
  lang: 'ko' | 'en'
  setup: SpeechSetup
  onChange(s: SpeechSetup | undefined): void
  onError(message: string): void
  onDismiss(): void
  down?: boolean
}) {
  const { t } = useI18n()
  return (
    <Popover label={t('voice.setup')} width={320} align="right" down={down} onDismiss={onDismiss}>
      <div style={{ padding: '8px 10px 4px', fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
        {t('voice.setup')}
      </div>
      <VoiceModels {...{ speech, hostId, lang, setup, onChange, onError }} />
    </Popover>
  )
}
export function VoiceModels({
  speech,
  hostId,
  lang,
  setup,
  onChange,
  onError,
  onBusy,
  configureKey,
  onRemove,
}: {
  configureKey?: (() => void) | undefined
  onRemove?: (model: SpeechModel) => void
  onBusy?: (busy: boolean) => void
  speech: PitterClient['speech']
  hostId: string
  lang: 'ko' | 'en'
  setup: SpeechSetup
  onChange(s: SpeechSetup | undefined): void
  onError(message: string): void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const downloading = setup.models.some((m) => m.state === 'downloading')
  useEffect(() => {
    if (!downloading) return
    let live = true
    let timer = setTimeout(poll, 1500)
    async function poll() {
      try {
        const next = await speech.setup(hostId, lang)
        if (live) onChange(next)
      } catch {
        // A brief disconnect is fine; it reads again next time.
      }
      if (live) timer = setTimeout(poll, 1500)
    }
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [downloading, speech, hostId, lang, onChange])

  const act = async (fn: () => Promise<SpeechSetup | undefined>) => {
    setBusy(true)
    onBusy?.(true)
    try {
      onChange(await fn())
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      onBusy?.(false)
    }
  }
  const pick = (m: SpeechModel) =>
    act(async () => {
      if (m.state === 'ready') {
        const selected = await speech.use(hostId, m.id, lang)
        return onRemove ? selected : undefined
      }
      await speech.download(hostId, m.id)
      const s = await speech.setup(hostId, lang)
      // Keeps reading progress even if the list does not reflect the start yet.
      return {
        ...s,
        models: s.models.map((x) => (x.id === m.id && x.state === 'none' ? { ...x, state: 'downloading' } : x)),
      }
    })
  if (onRemove)
    return (
      <ModelBrowser
        setup={setup}
        locked={busy || downloading}
        pick={pick}
        remove={onRemove}
        configureKey={configureKey}
      />
    )
  // A cloud model that was not downloaded needs a key, so it cannot be turned on here.
  const models = setup.models
    .filter((m) => m.where === 'device' || m.state === 'ready')
    .sort((a, b) => Number(b.recommended) - Number(a.recommended))
  return (
    <>
      {' '}
      <div style={{ padding: '0 10px 8px', fontSize: 12.5, lineHeight: 1.5, color: 'var(--muted)' }}>
        {models.length ? t('voice.setupBody') : t('voice.noModels')}
      </div>
      {models.map((m) => (
        <div
          key={m.id}
          data-speech-model={m.id}
          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 6px 6px 10px' }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, color: 'var(--text)' }}>
              {m.label}
              {m.recommended && (
                <span style={{ marginLeft: 6, fontSize: 11.5, color: 'var(--accent)' }}>{t('voice.recommended')}</span>
              )}
            </div>
            <div style={{ fontSize: 12, color: m.state === 'failed' ? 'var(--redtext)' : 'var(--muted)' }}>
              {m.state === 'failed'
                ? t('voice.downloadFailed')
                : m.where === 'cloud'
                  ? t('voice.cloud')
                  : m.sizeBytes
                    ? size(m.sizeBytes)
                    : ''}
            </div>
          </div>
          {setup.enabled && setup.modelId === m.id && m.state === 'ready' ? (
            <span role="status">{t('voice.selected')}</span>
          ) : m.state === 'downloading' ? (
            <span role="status" style={{ padding: '0 8px', fontSize: 12.5, color: 'var(--muted)' }}>
              {t('voice.downloading', { percent: Math.round((m.progress ?? 0) * 100) })}
            </span>
          ) : (
            <button
              disabled={busy || downloading}
              aria-label={`${m.label} ${t(m.state === 'ready' ? 'voice.use' : 'voice.download')}`}
              onClick={() => void pick(m)}
              style={popButton}
            >
              {t(m.state === 'ready' ? 'voice.use' : 'voice.download')}
            </button>
          )}
        </div>
      ))}
    </>
  )
}
