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

/** Turns a key written like `Shift+Tab` into CDP key input. */
export function parseKeys(spec: string): Key {
  const bad = () =>
    new ActionError('bad_request', `Unknown key: ${spec}. Write it like Enter, ArrowDown, Shift+Tab or Meta+A.`)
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
      `${spec} would touch the user's clipboard and cannot be used. Use fill to enter text, and snapshot or evaluate to read.`,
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
    // On Mac, select all is handled by the app menu, so send it as an editing command.
    ...(command && upper === 'A' ? { commands: ['selectAll'] } : {}),
  }
}
