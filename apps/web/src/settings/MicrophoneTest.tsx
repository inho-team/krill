import { encodeMonoWav, silenceMonitor } from '@pitter/orca-client/dictation'
import { DICTATION_RATE, type SpeechSetup } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { dictate } from '../voice/dictation.js'
import { recordMic, type Recorder } from '../voice/recorder.js'
import { createSpellingPass, vocabulary } from '../voice/vocabulary.js'

const limit = 10
type Props = { setup: SpeechSetup; speech: PitterClient['speech']; id: string }
type Clip = { url: string; samples: Float32Array; quiet: boolean }
type Run = { controller: AbortController; recorder?: Recorder; timer?: ReturnType<typeof setTimeout> }
function dispose(run: Run | undefined) {
  if (!run) return
  run.controller.abort()
  clearTimeout(run.timer)
  void run.recorder?.stop()
}

export function MicrophoneTest({ setup, speech, id }: Props) {
  const { t, lang } = useI18n()
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'stopping' | 'sending'>('idle')
  const [meter, setMeter] = useState({ level: 0, seconds: 0, clipped: false })
  const [clip, show] = useState<Clip>()
  const [error, fail] = useState('')
  const [result, heard] = useState('')
  const current = useRef<Run>(undefined)
  const model = setup.enabled && setup.models.find((m) => m.state === 'ready' && m.id === setup.modelId)
  useEffect(() => () => dispose(current.current), [])
  useEffect(
    () => () => {
      if (clip) URL.revokeObjectURL(clip.url)
    },
    [clip],
  )
  function clear() {
    dispose(current.current)
    finish.current = () => {}
    current.current = undefined
    show(undefined)
    heard('')
    fail('')
    setPhase('idle')
  }
  const finish = useRef<() => void>(() => {})
  async function start() {
    clear()
    const run: Run = { controller: new AbortController() }
    current.current = run
    const signal = run.controller.signal
    const samples = new Float32Array(limit * DICTATION_RATE)
    const analyzer = silenceMonitor(DICTATION_RATE)
    let count = 0
    let quiet = true
    setMeter({ level: 0, seconds: 0, clipped: false })
    setPhase('starting')
    try {
      const recorder = await recordMic((chunk) => {
        if (signal.aborted) return
        const frame = chunk.subarray(0, samples.length - count)
        if (!frame.length) return
        samples.set(frame, count)
        count += frame.length
        const state = analyzer.feed(frame)
        if (state.lastSpeechAt > 0) quiet = false
        setMeter({ level: state.level, seconds: count / DICTATION_RATE, clipped: state.isClipping })
        if (count === samples.length && run.recorder) finish.current()
      })
      if (signal.aborted) {
        await recorder.stop()
        return
      }
      run.recorder = recorder
      finish.current = () => {
        if (signal.aborted || !run.recorder) return
        clearTimeout(run.timer)
        finish.current = () => {}
        delete run.recorder
        setPhase('stopping')
        void recorder
          .stop()
          .then(() => {
            if (signal.aborted) return
            if (!count) fail(t('voice.nothing'))
            else {
              const data = samples.slice(0, count)
              show({ samples: data, quiet, url: URL.createObjectURL(encodeMonoWav(data, DICTATION_RATE)) })
            }
            setPhase('idle')
          })
          .catch(() => {
            if (!signal.aborted) {
              fail(t('voice.failed'))
              setPhase('idle')
            }
          })
      }
      setPhase('recording')
      run.timer = setTimeout(finish.current, limit * 1000)
    } catch (e) {
      if (signal.aborted) return
      fail(
        t(
          e instanceof DOMException && e.name === 'NotAllowedError'
            ? 'voice.denied'
            : e instanceof DOMException && e.name === 'NotSupportedError'
              ? 'voice.unsupported'
              : 'voice.noMic',
        ),
      )
      setPhase('idle')
    }
  }
  async function transcribe(samples: Float32Array) {
    const signal = current.current?.controller.signal
    if (!signal || signal.aborted || !model) return
    setPhase('sending')
    fail('')
    heard('')
    try {
      // It may have been switched to a cloud model from another device while recording.
      const latest = await speech.setup(id, lang)
      signal.throwIfAborted()
      if (
        !latest.enabled ||
        latest.modelId !== model.id ||
        !latest.models.some((m) => m.id === model.id && m.where === model.where && m.state === 'ready')
      ) {
        fail(t('settings.micChanged'))
        return
      }
      const prefs = vocabulary(id)
      const terms = prefs.terms.length
        ? await speech.manage(id, { op: 'vocabulary' }, lang).then(
            (r) => r.terms,
            () => undefined,
          )
        : undefined
      signal.throwIfAborted()
      const pass = createSpellingPass(prefs, terms)
      const session = await dictate({
        speech,
        hostId: id,
        signal,
        record: async (feed) => {
          feed(samples)
          return { stop: async () => {} }
        },
        heard: () => {},
        stopped: () => {},
      })
      const cancel = () => session.cancel()
      if (signal.aborted) return cancel()
      signal.addEventListener('abort', cancel, { once: true })
      try {
        const text = await session.finish()
        if (!signal.aborted) heard(pass(text) || t('voice.nothing'))
      } finally {
        signal.removeEventListener('abort', cancel)
      }
    } catch {
      if (!signal.aborted) fail(t('voice.failed'))
    } finally {
      if (!signal.aborted) setPhase('idle')
    }
  }
  return (
    <div className="mic-test" data-setting="voiceTest">
      <div className="cleanup-actions">
        {phase === 'idle' && <button onClick={() => void start()}>{t('settings.voiceTest')}</button>}
        {phase === 'recording' && <button onClick={() => finish.current()}>{t('settings.micStop')}</button>}
        {(phase !== 'idle' || clip) && (
          <button onClick={clear}>{t(clip && phase === 'idle' ? 'settings.micClear' : 'settings.quickCancel')}</button>
        )}
      </div>
      <small>{t('settings.micLocal')}</small>
      {phase === 'recording' && (
        <div>
          <meter min={0} max={1} value={meter.level} aria-label={t('settings.micLevel')} /> {meter.seconds.toFixed(1)} /{' '}
          {limit} s {meter.clipped && t('settings.micLoud')}
        </div>
      )}
      {phase !== 'idle' && phase !== 'recording' && (
        <span role="status">{t(phase === 'starting' ? 'voice.starting' : 'voice.finishing')}</span>
      )}
      {clip && (
        <>
          <span>{t(clip.quiet ? 'settings.micQuiet' : 'settings.micGood')}</span>
          <audio controls src={clip.url} aria-label={t('settings.micReplay')} />
          {model ? (
            <div className="cleanup-actions">
              <button disabled={phase !== 'idle'} onClick={() => void transcribe(clip.samples)}>
                {t('settings.micSend', { model: model.label })}
              </button>
              <small>{t(model.where === 'cloud' ? 'voice.cloud' : 'settings.micDevice')}</small>
            </div>
          ) : (
            <small>{t('voice.enableFirst')}</small>
          )}
        </>
      )}
      {result && <output>{result}</output>}
      {error && <div role="alert">{error}</div>}
    </div>
  )
}
