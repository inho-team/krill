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

/** 조합키 하나: 차례로 누르고 거꾸로 뗀다. 누른 수정 키는 뒤따르는 키의 표시에 싣는다. */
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

/** 켜 둔 수정 키와 함께 키 하나를 누른다. */
export const withMods = (mods: Mod[], code: string): ScreenInput[] =>
  chord([...ORDER.filter((m) => mods.includes(m)).map((m) => MOD_CODE[m]), code])

/** 글자 하나가 자판의 어느 키인지. 수정 키와 함께 누를 때만 쓴다. */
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
 * 글 칸의 앞 글과 지금 글을 견줘 그 컴퓨터에 보낼 입력을 만든다.
 * 한글은 조합하는 동안 앞 글자가 바뀌므로, 달라진 곳부터 지우고 다시 쓴다. 줄바꿈은 Enter다.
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
