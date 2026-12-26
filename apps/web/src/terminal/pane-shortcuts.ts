import type { Direction } from './pane-layout.js'

type Chord = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode'>
type PaneAction = Direction | 'previous' | 'next' | 'zoom' | 'chat'
type Binding = { action: PaneAction; code: string; shift?: boolean; alt?: boolean }
const shared: Binding[] = [
  { action: 'previous', code: 'BracketLeft' },
  { action: 'next', code: 'BracketRight' },
  { action: 'zoom', code: 'Enter', shift: true },
  { action: 'chat', code: 'KeyJ', shift: true },
]
const apple: Binding[] = [...shared, { action: 'right', code: 'KeyD' }, { action: 'down', code: 'KeyD', shift: true }]
const other: Binding[] = [
  { action: 'chat', code: 'F11', shift: true },
  ...shared,
  { action: 'right', code: 'KeyD', shift: true },
  { action: 'down', code: 'KeyD', shift: true, alt: true },
]

// Uses the key in the same position with a Korean layout too. Ctrl+D and AltGr combinations are left to the shell.
export function paneShortcut(e: Chord, mac: boolean): PaneAction | undefined {
  if (e.isComposing || e.keyCode === 229 || (!e.metaKey && !e.ctrlKey && !e.altKey)) return
  return (mac ? apple : other).find(
    (b) =>
      b.code === e.code &&
      e.shiftKey === !!b.shift &&
      e.altKey === !!b.alt &&
      e.metaKey === (mac && !b.alt) &&
      e.ctrlKey === (!mac && !b.alt),
  )?.action
}

export function paneHint(action: PaneAction, mac = navigator.platform.startsWith('Mac')) {
  const binding = (mac ? apple : other).find((b) => b.action === action)!
  const key = binding.code.replace(/^Key/, '').replace('BracketLeft', '[').replace('BracketRight', ']')
  if (mac) return '⌘' + (binding.shift ? '⇧' : '') + (key === 'Enter' ? '↩' : key)
  return (binding.alt ? 'Alt+' : 'Ctrl+') + (binding.shift ? 'Shift+' : '') + key
}
