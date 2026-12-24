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
  /** 시험에서 마이크를 바꾼다. */
  record?: Record
}

const usable = (s: SpeechSetup) => s.enabled && s.models.some((m) => m.id === s.modelId && m.state === 'ready')

/** 마이크 단추의 상태. setup은 기기의 받아쓰기가 꺼졌거나 모델이 없어 사용자가 골라야 하는 때다. */
export function useDictation(source: VoiceSource, onText: (text: string) => void, onError: (message: string) => void) {
  const { t, lang } = useI18n()
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'finishing'>('idle')
  const [heard, setHeard] = useState('')
  const [setup, setSetup] = useState<SpeechSetup>()
  const active = useRef<Dictation>(undefined)
  const heardNow = useRef('')
  // 취소하거나 화면이 닫힌 뒤 늦게 온 답은 버린다.
  const turn = useRef(0)
  const latest = useRef({ onText, onError })
  useEffect(() => {
    latest.current = { onText, onError }
  })

  const explain = useCallback(
    (e: unknown) => {
      const name = e instanceof DOMException ? e.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError') return t('voice.denied')
      if (name === 'NotFoundError') return t('voice.noMic')
      if (name === 'NotSupportedError') return t('voice.unsupported')
      return e instanceof Error && e.message ? e.message : t('voice.failed')
    },
    [t],
  )
  const reset = useCallback(() => {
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
    setState('finishing')
    let text = ''
    let error: string | undefined
    try {
      text = await d.finish()
      if (!text) error = t('voice.nothing')
    } catch (e) {
      // 끊겨도 그때까지 받아쓴 글은 남긴다.
      text = heardNow.current
      error = explain(e)
    }
    if (mine !== turn.current) return
    reset()
    if (text) latest.current.onText(text)
    if (error) latest.current.onError(error)
  }, [explain, reset, t])

  const { speech, hostId, worktreeId, record = recordMic } = source
  const start = useCallback(async () => {
    const mine = ++turn.current
    setState('starting')
    try {
      const s = await speech.setup(hostId, lang)
      if (mine !== turn.current) return
      if (!usable(s)) {
        setSetup(s)
        setState('idle')
        return
      }
      const d = await dictate({
        speech,
        hostId,
        worktreeId,
        record,
        heard: (text) => {
          if (mine !== turn.current) return
          heardNow.current = text
          setHeard(text)
        },
        stopped: () => void finish(),
      })
      if (mine !== turn.current) return d.cancel()
      active.current = d
      setState('recording')
    } catch (e) {
      if (mine !== turn.current) return
      reset()
      latest.current.onError(explain(e))
    }
  }, [speech, hostId, worktreeId, record, lang, explain, finish, reset])

  // 탭을 닫거나 다른 기기로 바뀌면 마이크를 놓는다.
  useEffect(
    () => () => {
      active.current?.cancel()
      active.current = undefined
      turn.current++
    },
    [hostId],
  )
  const dismissSetup = useCallback(() => setSetup(undefined), [])
  return { state, heard, setup, setSetup, dismissSetup, start, finish, cancel, lang }
}
