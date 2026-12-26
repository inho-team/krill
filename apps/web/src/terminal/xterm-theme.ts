import { terminalPalettes, type PitterSettings, type TerminalColors } from '@pitter/protocol'
import type { ITheme } from '@xterm/xterm'

// Uses Orca's default ANSI palette. The source commit and license are in NOTICE.md.
const themes = {
  'Ghostty Default Style Dark': {
    background: '#282c34',
    foreground: '#ffffff',
    cursor: '#ffffff',
    cursorAccent: '#282c34',
    selectionBackground: '#5a7898',
    selectionForeground: '#ffffff',
    black: '#1d1f21',
    red: '#cc6666',
    green: '#b5bd68',
    yellow: '#f0c674',
    blue: '#81a2be',
    magenta: '#b294bb',
    cyan: '#8abeb7',
    white: '#c5c8c6',
    brightBlack: '#666666',
    brightRed: '#d54e53',
    brightGreen: '#b9ca4a',
    brightYellow: '#e7c547',
    brightBlue: '#7aa6da',
    brightMagenta: '#c397d8',
    brightCyan: '#70c0b1',
    brightWhite: '#eaeaea',
  },

  'Builtin Tango Light': {
    background: '#ffffff',
    foreground: '#2e3434',
    cursor: '#2e3434',
    cursorAccent: '#ffffff',
    selectionBackground: '#accef7',
    selectionForeground: '#2e3434',
    black: '#2e3436',
    red: '#cc0000',
    green: '#4e9a06',
    yellow: '#8e7700',
    blue: '#3465a4',
    magenta: '#75507b',
    cyan: '#05727e',
    white: '#6a6a6a',
    brightBlack: '#555753',
    brightRed: '#ef2929',
    brightGreen: '#1b7a1b',
    brightYellow: '#6d5a00',
    brightBlue: '#204a87',
    brightMagenta: '#ad7fa8',
    brightCyan: '#034b50',
    brightWhite: '#3d3d3d',
  },
}

export function xtermTheme(el: boolean | Element): ITheme {
  const light = typeof el === 'boolean' ? el : el.ownerDocument.documentElement.classList.contains('light')
  return { ...themes[light ? 'Builtin Tango Light' : 'Ghostty Default Style Dark'], overviewRulerBorder: '#00000000' }
}

export function terminalPalette(s: PitterSettings, lightSlot: boolean) {
  const name = lightSlot ? s.terminalThemeLight : s.terminalThemeDark
  const id = lightSlot ? s.terminalCustomLight : s.terminalCustomDark
  const custom = s.terminalCustomThemes.find((c) => c.id === id)
  const base: TerminalColors = custom?.terminal ?? (name === 'default' ? {} : terminalPalettes[name])
  const colors = { ...base, ...(lightSlot ? s.terminalColorOverridesLight : s.terminalColorOverrides) }
  return { colors, backgroundOpacity: s.terminalBackgroundOpacity, cursorOpacity: s.terminalCursorOpacity }
}

export function renderTheme(el: Element, palette: ReturnType<typeof terminalPalette>): ITheme {
  const { colors, cursorOpacity, backgroundOpacity } = palette
  const theme: ITheme = { ...xtermTheme(el), ...colors }
  if (cursorOpacity < 100 && theme.cursor && /^#[0-9a-f]{6}$/i.test(theme.cursor))
    theme.cursor += Math.round((cursorOpacity * 255) / 100)
      .toString(16)
      .padStart(2, '0')
  // Avoids painting the background color twice on the outer margin and the body.
  if (backgroundOpacity < 100 && theme.background) theme.background = theme.background.slice(0, 7) + '00'
  return theme
}
