import type { ButtonHTMLAttributes } from 'react'
import type { useDictation } from './use-dictation.js'

export function voiceGesture(
  voice: ReturnType<typeof useDictation>,
  activateVoice: (gesture: boolean) => void,
): ButtonHTMLAttributes<HTMLButtonElement> {
  return {
    onPointerDown: (e) => {
      if (e.button !== 0 || !e.isPrimary) return
      e.currentTarget.setPointerCapture(e.pointerId)
      activateVoice(true)
    },
    onPointerUp: (e) => {
      if (e.isPrimary && e.button === 0) voice.release()
    },
    onPointerCancel: voice.cancel,
    onKeyDown: (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        if (!e.repeat) activateVoice(true)
      }
    },
    onKeyUp: (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        voice.release()
      }
    },
    onClick: (e) => {
      if (e.detail === 0) activateVoice(false)
    },
  }
}
