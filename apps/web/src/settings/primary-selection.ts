import { useEffect } from 'react'

type Mode = 'auto' | 'on' | 'off'
type Control = HTMLInputElement | HTMLTextAreaElement
function textField(el: EventTarget | null): el is Control {
  return (
    (el instanceof HTMLTextAreaElement ||
      (el instanceof HTMLInputElement && ['search', 'text', 'url', 'tel'].includes(el.type))) &&
    !el.closest(
      '.xterm,[data-private-input],[autocomplete="one-time-code"],[autocomplete="current-password"],[autocomplete="new-password"]',
    )
  )
}

export function selectionEnabled(mode: Mode, agent: string) {
  return mode === 'auto' ? /Macintosh|Linux/.test(agent) && !/Android/.test(agent) : mode === 'on'
}

type Paste = (text: string, e: MouseEvent) => void
const editors = new WeakMap<Element, Paste>()
export function registerSelectionEditor(el: Element, paste: Paste) {
  editors.set(el, paste)
  return () => {
    editors.delete(el)
  }
}

// Selected text is kept only in this window. Not shared with the normal clipboard.
export function usePrimarySelection(mode: Mode) {
  useEffect(() => {
    const enabled = selectionEnabled(mode, navigator.userAgent)
    let selected = ''
    let pending: Element | null = null
    let until = 0
    function capture() {
      const el = document.activeElement
      let text = ''
      if (textField(el)) {
        if ((el.selectionEnd ?? 0) - (el.selectionStart ?? 0) > 65536) {
          selected = ''
          return
        }
        text = el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0)
      } else if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
        text = document.getSelection()?.toString() ?? ''
      }
      if (text) selected = text.length <= 65536 ? text : ''
    }
    function down(e: MouseEvent) {
      pending = null
      if (e.button !== 1 || !(e.target instanceof Element)) return
      const target = e.target
      const editor = target.closest('.cm-content')
      const paste = editor && editors.get(editor)
      if (!paste && (!textField(target) || target.disabled || target.readOnly)) return
      if (enabled) capture()
      pending = editor ?? target
      until = Date.now() + 750
      e.preventDefault()
      e.stopPropagation()
      if (!enabled || !selected) return
      if (paste) {
        paste(selected, e)
        return
      }
      if (!textField(target)) return
      target.focus()
      if (document.activeElement !== target) return
      const from = target.selectionStart ?? 0
      const to = target.selectionEnd ?? from
      const limit = target.maxLength
      const text = limit < 0 ? selected : selected.slice(0, Math.max(0, limit - target.value.length + to - from))
      if (!text) return
      const options = { bubbles: true, inputType: 'insertFromPaste', data: text }
      if (!target.dispatchEvent(new InputEvent('beforeinput', { ...options, cancelable: true }))) return
      target.setRangeText(text, from, to, 'end')
      target.dispatchEvent(new InputEvent('input', options))
    }
    function suppress(e: Event) {
      if (e instanceof InputEvent && (!e.isTrusted || e.inputType !== 'insertFromPaste')) return
      if (Date.now() <= until && e.target instanceof Node && pending?.contains(e.target)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    const clear = () => {
      pending = null
    }
    if (enabled) document.addEventListener('selectionchange', capture)
    document.addEventListener('mousedown', down, true)
    document.addEventListener('keydown', clear, true)
    document.addEventListener('paste', suppress, true)
    document.addEventListener('beforeinput', suppress, true)
    return () => {
      document.removeEventListener('selectionchange', capture)
      document.removeEventListener('mousedown', down, true)
      document.removeEventListener('keydown', clear, true)
      document.removeEventListener('paste', suppress, true)
      document.removeEventListener('beforeinput', suppress, true)
    }
  }, [mode])
}
