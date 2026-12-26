import { Select } from '../theme/pick.js'
import { compareSpeechModel, comparisonLanguages, type SpeechRating } from '@pitter/orca-client/dictation'
import type { SpeechModel, SpeechSetup } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'

function Quality({ rating }: { rating: SpeechRating | undefined }) {
  const { t } = useI18n()
  if (!rating) return <small>{t('voice.unknownModel')}</small>
  if (rating.kind !== 'rated')
    return <small>{t(rating.kind === 'unsupported' ? 'voice.languageUnsupported' : 'voice.unmeasured')}</small>
  const r = rating.errorRate
  const score = t(`voice.tier${rating.tier}`)
  return (
    <small>
      {t('voice.quality')} {score} · {t(r.metric === 'cer' ? 'voice.cer' : 'voice.wer')} {r.percent}% ·{' '}
      {r.test === 'fleurs' ? 'FLEURS' : 'LibriSpeech'} {t('voice.samples', { count: r.clips })} · {r.measuredOn}
    </small>
  )
}

export function ModelBrowser({
  setup,
  locked,
  pick,
  configureKey,
  remove,
}: {
  setup: SpeechSetup
  locked: boolean
  pick: (model: SpeechModel) => void
  configureKey: (() => void) | undefined
  remove: (model: SpeechModel) => void
}) {
  const { t, lang } = useI18n()
  const selected = setup.models.find((m) => m.id === setup.modelId)
  const [source, choose] = useState(selected?.where ?? 'device')
  const [language, compare] = useState<string>(lang)
  const names = new Intl.DisplayNames([lang], { type: 'language' })
  const languages = comparisonLanguages
    .map((code) => ({ code, label: names.of(code) ?? code }))
    .sort((a, b) => a.label.localeCompare(b.label, lang))
  const models = setup.models
    .filter((m) => m.where === source)
    .map((m) => ({ m, profile: compareSpeechModel(m.id, language) }))
  const rank = (row: (typeof models)[number]) =>
    row.profile?.quality.kind === 'unsupported' ? 2 : row.m.recommended ? 0 : 1
  models.sort((a, b) => rank(a) - rank(b))
  return (
    <section className="voice-catalog" data-setting="voiceCompare">
      <h3 className="settings-caption">{t('settings.voiceCompare')}</h3>
      <div className="voice-filters">
        <label>
          {t('voice.location')}
          <Select
            compact
            aria-label={t('voice.location')}
            value={source}
            onChange={(v) => choose(v === 'device' ? 'device' : 'cloud')}
            options={[
              { value: 'device', label: t('voice.localModels') },
              { value: 'cloud', label: t('voice.cloudModels') },
            ]}
          />
        </label>
        <label>
          {t('voice.compareLanguage')}
          <Select
            compact
            aria-label={t('voice.compareLanguage')}
            value={language}
            onChange={(v) => compare(v)}
            options={languages.map(({ code, label }) => ({ value: code, label: label }))}
          />
        </label>
      </div>
      <small>{t('voice.comparisonHint')}</small>
      {source === 'cloud' && (
        <div className="cleanup-actions">
          <span>{t('voice.cloud')}</span>
          {configureKey && (
            <button disabled={locked} onClick={configureKey}>
              {t('settings.voiceKey')}
            </button>
          )}
        </div>
      )}
      {!models.length && <p>{t('voice.emptySource')}</p>}
      {models.map(({ m, profile }) => (
        <div className="voice-model-row" key={m.id} data-speech-model={m.id}>
          <div>
            <strong>{m.label}</strong>
            {m.recommended && <span className="voice-recommended">{t('voice.recommended')}</span>}
            <small>
              {[
                m.sizeBytes ? size(m.sizeBytes) : null,
                profile ? t(profile.streaming ? 'voice.streaming' : 'voice.batch') : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
            <Quality rating={profile?.quality} />
          </div>
          <div className="cleanup-actions">
            <ModelAction model={m} selected={setup.enabled && setup.modelId === m.id} locked={locked} pick={pick} />
            {m.where === 'device' && m.state === 'ready' && (
              <button disabled={locked} onClick={() => remove(m)}>
                {t('settings.voiceRemove', { name: m.label })}
              </button>
            )}
          </div>
        </div>
      ))}
    </section>
  )
}

function ModelAction({
  model: m,
  selected,
  locked,
  pick,
}: {
  model: SpeechModel
  selected: boolean
  locked: boolean
  pick: (model: SpeechModel) => void
}) {
  const { t } = useI18n()
  if (m.state === 'downloading')
    return (
      <span role="status">
        {m.unpacking ? t('voice.unpacking') : t('voice.downloading', { percent: Math.round((m.progress ?? 0) * 100) })}
      </span>
    )
  if (m.state !== 'ready' && m.where === 'cloud') return <small>{t('voice.needsKey')}</small>
  if (selected && m.state === 'ready') return <span role="status">{t('voice.selected')}</span>
  const action = t(m.state === 'ready' ? 'voice.use' : m.state === 'failed' ? 'compare.retry' : 'voice.download')
  return (
    <button aria-label={m.label + ' ' + action} disabled={locked} onClick={() => pick(m)}>
      {action}
    </button>
  )
}

export const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)}GB` : `${Math.round(bytes / 1e6)}MB`)
