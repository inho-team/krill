import { MicrophoneTest } from './MicrophoneTest.js'
import { VoiceVocabulary } from './VoiceVocabulary.js'
import { inputPreferences, saveInput, intervals, type InputPreferences } from '../voice/input-preferences.js'
import type { SpeechChange, SpeechChangeResult, SpeechSetup } from '@pitter/protocol'
import { useState, useEffect } from 'react'
import { VoiceModels } from '../voice/VoiceSetup.js'
import { useI18n } from '../i18n/index.js'
import type { PitterClient } from '../api/client.js'

export function Dictation({
  id,
  speech,
  client,
}: {
  client: PitterClient['settings']
  id: string
  speech: PitterClient['speech']
}) {
  const { lang, t } = useI18n()
  const [setup, update] = useState<SpeechSetup>()
  const [pending, setPending] = useState(false)
  const [modelBusy, setModelBusy] = useState(false)
  const [key, setKey] = useState<SpeechChangeResult['key'] | null>()
  const [secret, setSecret] = useState('')
  const [problem, setProblem] = useState(false)
  useEffect(() => {
    let live = true
    speech.manage(id, { op: 'keyStatus' }, lang).then(
      (r) => {
        if (live) setKey(r.key ?? null)
      },
      () => {
        if (live) setKey(null)
      },
    )
    return () => {
      live = false
    }
  }, [speech, id, lang])
  async function change(edit: SpeechChange) {
    setPending(true)
    setProblem(false)
    try {
      const result = await speech.manage(id, edit, lang)
      if (result.key) {
        setSecret('')
        setKey(result.key)
        update(await speech.setup(id, lang))
      } else if (result.setup) update(result.setup)
      else setProblem(true)
    } catch {
      setProblem(true)
    } finally {
      setPending(false)
    }
  }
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
  const locked = modelBusy || setup.models.some((m) => m.state === 'downloading')
  const ready = setup.models.filter((m) => m.where === 'device' && m.state === 'ready')
  return (
    <section className="prefs-list quick-editor voice-options">
      <fieldset disabled={pending}>
        <fieldset disabled={locked}>
          <label className="quick-check" data-setting="voiceEnabled">
            <input
              type="checkbox"
              checked={setup.enabled}
              disabled={!setup.enabled && !setup.models.some((m) => m.id === setup.modelId && m.state === 'ready')}
              onChange={(e) => void change({ op: 'enabled', enabled: e.target.checked })}
            />
            {t('settings.voiceEnabled')}
          </label>
          {setup.mode && (
            <label data-setting="voiceMode">
              {t('settings.voiceMode')}
              <select
                value={setup.mode}
                onChange={(e) => void change({ op: 'mode', mode: e.target.value as NonNullable<SpeechSetup['mode']> })}
              >
                <option value="auto">{t('settings.voiceAuto')}</option>
                <option value="toggle">{t('settings.voiceToggle')}</option>
                <option value="hold">{t('settings.voiceHold')}</option>
              </select>
            </label>
          )}
          {setup.removeFillerWords !== undefined && (
            <small data-setting="voiceFill">
              {t('settings.voiceFill')} · {t(setup.removeFillerWords ? 'settings.voiceOn' : 'settings.voiceOff')}
            </small>
          )}
        </fieldset>
        <div>
          <VoiceModels
            speech={speech}
            hostId={id}
            setup={setup}
            lang={lang}
            onChange={update}
            onError={fail}
            onBusy={setModelBusy}
          />
        </div>
        <fieldset disabled={locked}>
          {ready.length > 0 && (
            <div className="cleanup-actions">
              {ready.map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    const selected = m.id === setup.modelId
                    if (
                      window.confirm(
                        t('settings.voiceDelete', { name: m.label }) +
                          (selected ? ' ' + t('settings.voiceActive') : ''),
                      )
                    )
                      void change({ op: 'delete', modelId: m.id, selected })
                  }}
                >
                  {t('settings.voiceRemove', { name: m.label })}
                </button>
              ))}
            </div>
          )}
          <AudioInput setup={setup} speech={speech} id={id} />
          {key === null ? (
            <small>{t('settings.voiceUnavailable')}</small>
          ) : (
            key && (
              <>
                <label data-setting="voiceKey">
                  {t('settings.voiceKey')}
                  <input
                    type="password"
                    autoComplete="new-password"
                    maxLength={1024}
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                  />
                </label>
                <small>
                  {t(
                    !key.configured
                      ? 'settings.voiceEmpty'
                      : key.protection === 'sealed'
                        ? 'settings.voiceSealed'
                        : key.protection === 'plaintext'
                          ? 'settings.voicePlain'
                          : 'settings.voiceUnknown',
                  )}
                </small>
                <div className="cleanup-actions">
                  <button
                    disabled={!secret.trim()}
                    onClick={() => {
                      if (window.confirm(t('settings.voiceWarn')))
                        void change({ op: 'keySet', configured: key.configured, apiKey: secret.trim() })
                    }}
                  >
                    {t('settings.voiceSave')}
                  </button>
                  {key.configured && (
                    <button
                      onClick={() => {
                        if (window.confirm(t('settings.voiceForget'))) void change({ op: 'keyClear' })
                      }}
                    >
                      {t('settings.voiceClear')}
                    </button>
                  )}
                </div>
              </>
            )
          )}
        </fieldset>
        <VoiceVocabulary id={id} speech={speech} client={client} />
        {problem && <div role="alert">{t('settings.voiceError')}</div>}
      </fieldset>
    </section>
  )
}

function AudioInput({ setup, speech, id }: { setup: SpeechSetup; speech: PitterClient['speech']; id: string }) {
  const { t } = useI18n()
  const [prefs, setPrefs] = useState(inputPreferences)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const media = navigator.mediaDevices
    if (!media?.enumerateDevices) return
    let live = true
    const refresh = () =>
      void media.enumerateDevices().then(
        (list) => {
          if (live) setDevices(list.filter((d) => d.kind === 'audioinput' && d.deviceId))
        },
        () => undefined,
      )
    refresh()
    media.addEventListener?.('devicechange', refresh)
    return () => {
      live = false
      media.removeEventListener?.('devicechange', refresh)
    }
  }, [])
  async function scan() {
    setBusy(true)
    setError('')
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      setDevices((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId))
    } catch (e) {
      setError(t(e instanceof DOMException && e.name === 'NotAllowedError' ? 'voice.denied' : 'voice.noMic'))
    } finally {
      stream?.getTracks().forEach((track) => track.stop())
      setBusy(false)
    }
  }
  function save(p: InputPreferences) {
    try {
      saveInput(p)
      setPrefs(p)
      setError('')
    } catch {
      setError(t('settings.voiceError'))
    }
  }
  const seconds = (n: number | null) => (n === null ? t('settings.voiceNever') : t('settings.voiceSecond', { n }))
  return (
    <>
      <small>{t('settings.voiceLocal')}</small>
      <label data-setting="voiceMic">
        {t('settings.voiceMic')}
        <select
          aria-label={t('settings.voiceMic')}
          value={prefs.deviceId}
          onChange={(e) =>
            save({
              ...prefs,
              deviceId: e.target.value,
              label: devices.find((d) => d.deviceId === e.target.value)?.label ?? '',
            })
          }
        >
          <option value="">{t('settings.voiceDefault')}</option>
          {prefs.deviceId && !devices.some((d) => d.deviceId === prefs.deviceId) && (
            <option value={prefs.deviceId}>
              {prefs.label} ({t('settings.voiceMissing')})
            </option>
          )}
          {devices.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || t('settings.voiceMic') + ' ' + (i + 1)}
            </option>
          ))}
        </select>
      </label>
      <div className="cleanup-actions">
        <button disabled={busy || !navigator.mediaDevices?.getUserMedia} onClick={() => void scan()}>
          {t('settings.voiceScan')}
        </button>
      </div>
      {error && <div role="alert">{error}</div>}
      <MicrophoneTest
        key={JSON.stringify([id, prefs.deviceId, setup.modelId, setup.enabled])}
        setup={setup}
        speech={speech}
        id={id}
      />
      <label className="quick-check" data-setting="terminalConfirmBeforeInsert">
        <input
          type="checkbox"
          checked={prefs.terminalConfirmBeforeInsert}
          onChange={(e) => save({ ...prefs, terminalConfirmBeforeInsert: e.target.checked })}
        />
        {t('settings.terminalConfirmBeforeInsert')}
      </label>
      <p>{t('settings.terminalVoiceHint')}</p>
      <label data-setting="voiceSilence">
        {t('settings.voiceSilence')}
        <select
          value={prefs.silence}
          onChange={(e) => save({ ...prefs, silence: e.target.value as InputPreferences['silence'] })}
        >
          {intervals.map((v) => (
            <option key={v} value={v}>
              {v === 'host'
                ? t('settings.voiceHost') + ' (' + seconds(setup.silence === undefined ? 60 : setup.silence) + ')'
                : seconds(v === 'never' ? null : Number(v))}
            </option>
          ))}
        </select>
      </label>
    </>
  )
}
