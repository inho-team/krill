import type { ITheme } from '@xterm/xterm'
import { PALETTES } from '../ui/tokens'

/** DESIGN.md에 없는 두 색. */
const MORE = {
  dark: { magenta: '#c9a2f2', cyan: '#7fd0d6', soft: 'rgba(232, 184, 107, 0.3)' },
  light: { magenta: '#7a3fb0', cyan: '#0f6b75', soft: 'rgba(232, 184, 107, 0.45)' },
}

export function terminalTheme(light: boolean): ITheme {
  const p = PALETTES[light ? 'light' : 'dark']
  const { magenta, cyan, soft } = MORE[light ? 'light' : 'dark']
  return {
    background: p.canvas,
    foreground: p.body,
    cursor: p.accentText,
    cursorAccent: p.canvas,
    selectionBackground: soft,
    overviewRulerBorder: p.canvas,
    black: light ? p.strong : p.control,
    red: p.need,
    green: p.done,
    yellow: p.accentText,
    blue: p.work,
    magenta,
    cyan,
    white: light ? p.control : p.body,
    brightBlack: p.muted,
    brightRed: p.need,
    brightGreen: p.done,
    brightYellow: p.accentText,
    brightBlue: p.work,
    brightMagenta: magenta,
    brightCyan: cyan,
    brightWhite: light ? p.raised : p.strong,
  }
}
