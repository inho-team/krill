import type { PitterSettings } from '@pitter/protocol'

type Shortcut = PitterSettings['chatSendShortcut']
type Key = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>

export function sendKeys(mac = navigator.platform.startsWith('Mac')) {
  const mod = mac ? '⌘ ' : 'Ctrl+'
  return {
    enter: 'Enter',
    'mod-enter': mod + 'Enter',
    'shift-enter': mac ? '⇧ Enter' : 'Shift+Enter',
    alternate: mac ? '⌘ ⌥ Enter' : 'Ctrl+Alt+Enter',
  }
}

/** The caller filters out keys during composition first. Separate from the key encoding of the terminal itself. */
export function chatEnter(e: Key, shortcut: Shortcut, mac = navigator.platform.startsWith('Mac')) {
  if (e.key !== 'Enter') return
  const mod = mac ? e.metaKey : e.ctrlKey
  if (e.shiftKey) {
    if (mod) return 'head'
    return shortcut === 'shift-enter' ? 'send' : 'newline'
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey) return 'newline'
  if (shortcut === 'enter') return mod ? 'alternate' : 'send'
  if (!mod) return 'newline'
  return shortcut === 'shift-enter' || e.altKey ? 'alternate' : 'send'
}
