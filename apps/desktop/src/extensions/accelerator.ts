// 누른 키가 앱 메뉴나 브라우저의 단축키인지. 확장의 단축키는 그 뒤에 받는다.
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

/** Electron의 단축키 글(CmdOrCtrl+Shift+B)이 누른 키와 같은지. */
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

/** 역할로 넣은 항목은 단축키를 적지 않으므로 여기서 안다. */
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
