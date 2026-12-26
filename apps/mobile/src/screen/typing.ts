import type { ScreenInput } from '@pitter/protocol'

/** 1 Shift, 2 Ctrl, 4 Alt, 8 Cmd */
export const MODS = { shift: 1, ctrl: 2, alt: 4, cmd: 8 } as const
export type Mod = keyof typeof MODS
const MOD_CODE: Record<Mod, string> = {
  shift: 'ShiftLeft',
  ctrl: 'ControlLeft',
  alt: 'AltLeft',
  cmd: 'MetaLeft',
}
const ORDER: Mod[] = ['ctrl', 'alt', 'shift', 'cmd']
const TEXT_MAX = 300

const bit = (code: string): number =>
  code.startsWith('Shift')
    ? 1
    : code.startsWith('Control')
      ? 2
      : code.startsWith('Alt')
        ? 4
        : code.startsWith('Meta')
          ? 8
          : 0

/** One key combination: pressed in order and released in reverse. A held modifier is included in the flags of the keys that follow. */
export function chord(codes: string[]): ScreenInput[] {
  const mods = (upTo: number) => codes.slice(0, upTo).reduce((m, c) => m | bit(c), 0)
  return [
    ...codes.map((code, i): ScreenInput => ({ type: 'key', code, down: true, mods: mods(i + 1) })),
    ...codes.map((_, i): ScreenInput => {
      const at = codes.length - 1 - i
      return { type: 'key', code: codes[at]!, down: false, mods: mods(at) }
    }),
  ]
}

/** Presses one key together with the modifiers that are on. */
export const withMods = (mods: Mod[], code: string): ScreenInput[] =>
  chord([...ORDER.filter((m) => mods.includes(m)).map((m) => MOD_CODE[m]), code])

/** Which keyboard key a character is. Used only when pressed with a modifier. */
export function codeOf(char: string): string | undefined {
  if (/^[a-z]$/i.test(char)) return `Key${char.toUpperCase()}`
  if (/^[0-9]$/.test(char)) return `Digit${char}`
  return (
    {
      ' ': 'Space',
      '-': 'Minus',
      '=': 'Equal',
      '[': 'BracketLeft',
      ']': 'BracketRight',
      ';': 'Semicolon',
      "'": 'Quote',
      ',': 'Comma',
      '.': 'Period',
      '/': 'Slash',
      '\\': 'Backslash',
      '`': 'Backquote',
    } as Record<string, string>
  )[char]
}

/**
 * Compares the text field's previous and current text to build the input for that computer.
 * While Hangul is being composed the previous character changes, so delete from the first difference and write again. A newline is Enter.
 */
export function typed(before: string, after: string): ScreenInput[] {
  const a = Array.from(before)
  const b = Array.from(after)
  let same = 0
  while (same < a.length && same < b.length && a[same] === b[same]) same++
  const out: ScreenInput[] = []
  for (let i = same; i < a.length; i++) out.push(...chord(['Backspace']))
  let text = ''
  const flush = () => {
    if (text) out.push({ type: 'text', text })
    text = ''
  }
  for (const ch of b.slice(same)) {
    if (ch === '\n') {
      flush()
      out.push(...chord(['Enter']))
    } else {
      if (text.length + ch.length > TEXT_MAX) flush()
      text += ch
    }
  }
  flush()
  return out
}
