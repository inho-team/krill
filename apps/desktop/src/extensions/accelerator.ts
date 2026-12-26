// Whether the pressed key is a shortcut of the app menu or browser. Extension shortcuts come after those.
import { pageKey } from '@pitter/protocol'
import type { Input, Menu } from 'electron'

const NAMED: Record<string, string> = {
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  '-': 'Minus',
  '=': 'Equal',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  plus: 'Equal',
}
const codeOf = (key: string) =>
  /^[a-z]$/i.test(key)
    ? `Key${key.toUpperCase()}`
    : /^\d$/.test(key)
      ? `Digit${key}`
      : (NAMED[key.toLowerCase()] ?? key)

/** Whether an Electron accelerator (CmdOrCtrl+Shift+B) matches the pressed key. */
export function matches(accelerator: string, k: Input, mac: boolean): boolean {
  const parts = accelerator.split('+').map((p) => p.trim())
  const key = parts.pop() ?? ''
  const has = (...names: string[]) => parts.some((p) => names.includes(p.toLowerCase()))
  const either = has('cmdorctrl', 'commandorcontrol')
  return (
    k.code === codeOf(key) &&
    k.shift === has('shift') &&
    k.alt === has('alt', 'option') &&
    k.meta === (has('cmd', 'command', 'super', 'meta') || (either && mac)) &&
    k.control === (has('ctrl', 'control') || (either && !mac))
  )
}

/** Items added by role do not state a shortcut, so they are listed here. */
const ROLES: Record<string, string> = {
  quit: 'CmdOrCtrl+Q',
  hide: 'Cmd+H',
  hideothers: 'Cmd+Alt+H',
  minimize: 'CmdOrCtrl+M',
  close: 'CmdOrCtrl+W',
  undo: 'CmdOrCtrl+Z',
  redo: 'Shift+CmdOrCtrl+Z',
  cut: 'CmdOrCtrl+X',
  copy: 'CmdOrCtrl+C',
  paste: 'CmdOrCtrl+V',
  selectall: 'CmdOrCtrl+A',
  togglefullscreen: 'Ctrl+Cmd+F',
}

export function pressesMenu(menu: Menu | null, k: Input, mac = process.platform === 'darwin'): boolean {
  if (pageKey(k, mac)) return true
  const on = (m: Menu): boolean =>
    m.items.some((i) => {
      const keys = i.accelerator ? String(i.accelerator) : i.role && ROLES[i.role.toLowerCase()]
      return (!!keys && matches(keys, k, mac)) || (!!i.submenu && on(i.submenu))
    })
  return !!menu && on(menu)
}
