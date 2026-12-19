import { ActionError } from './errors.js'

const MODIFIERS: Record<string, number> = { alt: 1, option: 1, control: 2, ctrl: 2, meta: 4, command: 4, shift: 8 }

const NAMED: Record<string, [code: string, vk: number, text?: string]> = {
  Enter: ['Enter', 13, '\r'],
  Tab: ['Tab', 9],
  Escape: ['Escape', 27],
  Backspace: ['Backspace', 8],
  Delete: ['Delete', 46],
  Space: ['Space', 32, ' '],
  ArrowLeft: ['ArrowLeft', 37],
  ArrowUp: ['ArrowUp', 38],
  ArrowRight: ['ArrowRight', 39],
  ArrowDown: ['ArrowDown', 40],
  Home: ['Home', 36],
  End: ['End', 35],
  PageUp: ['PageUp', 33],
  PageDown: ['PageDown', 34],
  ...Object.fromEntries(
    Array.from({ length: 12 }, (_, i): [string, [string, number]] => [`F${i + 1}`, [`F${i + 1}`, 112 + i]]),
  ),
}

export type Key = {
  key: string
  code: string
  windowsVirtualKeyCode: number
  modifiers: number
  text?: string
  commands?: string[]
}

/** `Shift+Tab`처럼 적은 키를 CDP 키 입력으로 바꾼다. */
export function parseKeys(spec: string): Key {
  const bad = () =>
    new ActionError('bad_request', `모르는 키다: ${spec}. Enter, ArrowDown, Shift+Tab, Meta+A처럼 적는다.`)
  const plus = spec === '+' || spec.endsWith('++')
  const parts = plus ? [...spec.slice(0, -2).split('+').filter(Boolean), '+'] : spec.split('+')
  const last = parts.pop()!
  let modifiers = 0
  for (const p of parts) {
    const bit = MODIFIERS[p.toLowerCase()]
    if (!bit) throw bad()
    modifiers |= bit
  }
  const command = (modifiers & 6) !== 0
  if (command && /^[cvx]$/i.test(last))
    throw new ActionError(
      'bad_request',
      `${spec}는 사용자의 클립보드를 건드려 쓸 수 없다. 글을 넣을 때는 fill, 읽을 때는 snapshot이나 evaluate를 쓴다.`,
    )
  const named = NAMED[last]
  if (named) {
    const [code, vk, text] = named
    return {
      key: last === 'Space' ? ' ' : last,
      code,
      windowsVirtualKeyCode: vk,
      modifiers,
      ...(text && !command ? { text } : {}),
    }
  }
  if ([...last].length !== 1) throw bad()
  const key = modifiers & 8 ? last.toUpperCase() : command ? last.toLowerCase() : last
  const upper = last.toUpperCase()
  const ascii = /^[A-Z0-9]$/.test(upper)
  return {
    key,
    code: ascii ? (/\d/.test(upper) ? `Digit${upper}` : `Key${upper}`) : '',
    windowsVirtualKeyCode: ascii ? upper.charCodeAt(0) : 0,
    modifiers,
    ...(command ? {} : { text: key }),
    // 맥에서는 전체 선택이 앱 메뉴의 일이라 편집 명령으로 보낸다.
    ...(command && upper === 'A' ? { commands: ['selectAll'] } : {}),
  }
}
