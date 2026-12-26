import { useEffect, useState, type RefObject } from 'react'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import type { ComposerProps } from './Composer.js'
import { chatEnter } from './send-shortcut.js'

function useModifier(box: RefObject<HTMLTextAreaElement | null>, enabled: boolean, withAlt: boolean) {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    const field = box.current
    if (!field || !enabled) return
    const mac = navigator.platform.startsWith('Mac')
    const modifier = mac ? 'Meta' : 'Control'
    let timer: ReturnType<typeof setTimeout> | undefined
    const release = () => {
      clearTimeout(timer)
      setHeld(false)
    }
    const down = (e: KeyboardEvent) => {
      if (e.repeat) return
      const chord = e.key === modifier || (withAlt && e.key === 'Alt')
      const mod = mac ? e.metaKey : e.ctrlKey
      const other = mac ? e.ctrlKey : e.metaKey
      if (!chord || !mod || other || e.shiftKey || e.altKey !== withAlt || e.isComposing || e.keyCode === 229)
        return release()
      clearTimeout(timer)
      // Keeps the button from flickering during short combinations such as copy and paste.
      timer = setTimeout(() => setHeld(document.hasFocus() && document.activeElement === field), 150)
    }
    field.addEventListener('keydown', down)
    field.addEventListener('keyup', release)
    field.addEventListener('blur', release)
    field.addEventListener('compositionstart', release)
    window.addEventListener('blur', release)
    document.addEventListener('visibilitychange', release)
    return () => {
      release()
      field.removeEventListener('keydown', down)
      field.removeEventListener('keyup', release)
      field.removeEventListener('blur', release)
      field.removeEventListener('compositionstart', release)
      window.removeEventListener('blur', release)
      document.removeEventListener('visibilitychange', release)
    }
  }, [box, enabled, withAlt])
  return held && enabled
}

export type SendControls = ReturnType<typeof useSendShortcut>

export function useSendShortcut(
  box: RefObject<HTMLTextAreaElement | null>,
  p: ComposerProps,
  hasDraft: boolean,
  sending: boolean,
  send: (queue: boolean) => void,
  pickerOpen: boolean,
) {
  const {
    settings: { chatSendShortcut: shortcut, chatQueueFollowUps: queue },
  } = usePitterSettings()
  const busy = sending || !!p.busy
  const head = !hasDraft && queue && !!p.onSendHead
  const alternate = hasDraft && p.working && !p.terminalDraft
  const held = useModifier(box, !busy && !pickerOpen && (alternate || head), shortcut === 'mod-enter')
  const preview = held ? (head ? 'head' : queue ? 'now' : 'queue') : undefined
  const enter = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const action = chatEnter(e, shortcut)
    if (!action || action === 'newline') return
    e.preventDefault()
    if (e.repeat || busy) return
    if (action === 'head' || (action === 'alternate' && head)) return p.onSendHead?.()
    send(action === 'alternate' ? !queue : queue)
  }
  const click = () => {
    if (preview === 'head') p.onSendHead?.()
    else send(preview ? !queue : queue)
  }
  return { preview, enter, click }
}
