import type { ITheme } from '@xterm/xterm'

/** The terminal's colors. They do not follow the skin. */
const COLORS = {
  dark: {
    canvas: '#08090a',
    raised: '#101214',
    control: '#212429',
    strong: '#f7f8f8',
    body: '#d0d6e0',
    muted: '#9197a1',
    accentText: '#d9a9e4',
    need: '#ff9a90',
    work: '#8fb4ff',
    done: '#7fd1a0',
    magenta: '#c9a2f2',
    cyan: '#7fd0d6',
    soft: 'rgba(232, 184, 107, 0.3)',
  },
  light: {
    canvas: '#f7f8f8',
    raised: '#ffffff',
    control: '#eceef1',
    strong: '#08090a',
    body: '#33373e',
    muted: '#5c626b',
    accentText: '#702979',
    need: '#b3261e',
    work: '#2d5bc9',
    done: '#1e7446',
    magenta: '#7a3fb0',
    cyan: '#0f6b75',
    soft: 'rgba(232, 184, 107, 0.45)',
  },
}

export function terminalTheme(light: boolean): ITheme {
  const p = COLORS[light ? 'light' : 'dark']
  const { magenta, cyan, soft } = p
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
