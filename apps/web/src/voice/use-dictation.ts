import { vocabulary, createSpellingPass } from './vocabulary.js'
import { inputPreferences } from './input-preferences.js'
import type { SpeechSetup } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { dictate, type Dictation } from './dictation.js'
import { recordMic, type Record } from './recorder.js'

export type VoiceSource = {
  speech: PitterClient['speech']
  hostId: string
  worktreeId?: string | undefined
  /** Replaces the microphone in tests. */
  record?: Record
}

const usable = (s: SpeechSetup) => s.enabled && s.models.some((m) => m.id === s.modelId && m.state === 'ready')

/** The microphone button's state. setup is when the device's dictation is off or has no model, so the user must choose. */
export function useDictation(
  source: VoiceSource,
  onText: (text: string, partial: boolean) => void,
  onError: (message: string) => void,
) {
  const { t, lang } = useI18n()
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'finishing'>('idle')
  const [heard, setHeard] = useState('')
  const [setup, setSetup] = useState<SpeechSetup>()
  type Press = { at: number; released?: number; mode?: SpeechSetup['mode']; controller: AbortController }
  const press = useRef<Press>(undefined)
  const active = useRef<Dictation>(undefined)
  const heardNow = useRef('')
  // Discards answers that arrive after cancelling or closing the screen.
  const turn = useRef(0)
  const latest = useRef({ onText, onError })
  useEffect(() => {
    latest.current = { onText, onError }
  })

  const explain = useCallback(
    (e: unknown) => {
      const name = e instanceof DOMException ? e.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError') return t('voice.denied')
      if (name === 'NotFoundError' || name === 'OverconstrainedError') return t('voice.noMic')
      if (name === 'NotSupportedError') return t('voice.unsupported')
      return e instanceof Error && e.message ? e.message : t('voice.failed')
    },
    [t],
  )
  const reset = useCallback(() => {
    press.current?.controller.abort()
    press.current = undefined
    turn.current++
    active.current = undefined
    heardNow.current = ''
    setHeard('')
    setState('idle')
  }, [])
  const cancel = useCallback(() => {
    active.current?.cancel()
    reset()
  }, [reset])
  const finish = useCallback(async () => {
    const d = active.current
    if (!d) return
    active.current = undefined
    const mine = turn.current
    press.current = undefined
    setState('finishing')
    let text = ''
    let error: string | undefined
    try {
      text = await d.finish()
      if (!text) error = t('voice.nothing')
    } catch (e) {
      // Even if cut off, keeps the text dictated so far.
      text = heardNow.current
      error = explain(e)
    }
    if (mine !== turn.current) return
    reset()
    if (text) latest.current.onText(text, error !== undefined)
    if (error) latest.current.onError(error)
  }, [explain, reset, t])

  const { speech, hostId, worktreeId, record = recordMic } = source
  const start = useCallback(
    async (gesture = false) => {
      const p: Press = { at: performance.now(), controller: new AbortController() }
      if (!gesture) p.released = 0
      press.current = p
      const mine = ++turn.current
      setState('starting')
      try {
        const prefs = vocabulary(hostId)
        const [s, words] = await Promise.all([
          speech.setup(hostId, lang),
          prefs.terms.length
            ? speech.manage(hostId, { op: 'vocabulary', worktreeId }, lang).then(
                (r) => r.terms,
                () => undefined,
              )
            : undefined,
        ])

        if (mine !== turn.current) return
        if (!usable(s)) {
          press.current = undefined
          setSetup(s)
          setState('idle')
          return
        }
        p.mode = s.mode ?? 'toggle'
        if (p.released !== undefined && (p.mode === 'hold' || (p.mode === 'auto' && p.released >= 300))) return reset()
        const choice = inputPreferences().silence
        const silence =
          choice === 'host' ? (s.silence === undefined ? 60 : s.silence) : choice === 'never' ? null : Number(choice)
        const correct = createSpellingPass(prefs, words)
        const d = await dictate({
          signal: p.controller.signal,
          silence: p.mode === 'hold' ? null : silence,
          speech,
          hostId,
          worktreeId,
          record,
          heard: (raw) => {
            if (mine !== turn.current) return
            const text = correct(raw)
            heardNow.current = text
            setHeard(text)
          },
          stopped: () => void finish(),
        })
        if (mine !== turn.current) return d.cancel()
        active.current = { ...d, finish: async () => correct(await d.finish()) }
        setState('recording')
      } catch (e) {
        if (mine !== turn.current) return
        reset()
        latest.current.onError(explain(e))
      }
    },
    [speech, hostId, worktreeId, record, lang, explain, finish, reset],
  )

  const release = () => {
    const p = press.current
    if (!p || p.released !== undefined) return
    p.released = performance.now() - p.at
    if (p.mode === 'hold' || (p.mode === 'auto' && p.released >= 300)) {
      if (active.current) void finish()
      else cancel()
    }
  }
  useEffect(() => {
    const interrupt = () => {
      if (press.current && press.current.released === undefined) cancel()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && press.current) cancel()
    }
    window.addEventListener('blur', interrupt)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('blur', interrupt)
      window.removeEventListener('keydown', escape)
    }
  }, [cancel])
  // Releases the microphone when the tab closes or the device changes.
  useEffect(
    () => () => {
      cancel()
      setSetup(undefined)
    },
    [hostId, worktreeId, cancel],
  )
  const dismissSetup = useCallback(() => setSetup(undefined), [])
  return { state, heard, setup, setSetup, dismissSetup, release, start, finish, cancel, lang }
}
