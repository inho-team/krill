import { terminalPalettes, type PitterSettings, type TerminalColors } from '@pitter/protocol'
import type { ITheme } from '@xterm/xterm'

/** 시안 색 토큰으로 xterm 테마를 만든다. 토큰에 없는 색(cyan 등)은 xterm 기본값을 둔다. */
export function xtermTheme(el: Element): ITheme {
  const css = getComputedStyle(el)
  const v = (name: string) => css.getPropertyValue(name).trim() || undefined
  const theme: ITheme = {
    background: v('--bg'),
    foreground: v('--text2'),
    cursor: v('--text2'),
    cursorAccent: v('--bg'),
    selectionBackground: 'rgba(232, 184, 107, 0.28)',
    black: v('--line'),
    red: v('--redtext'),
    green: v('--green'),
    yellow: v('--hash'),
    blue: v('--blue'),
    magenta: v('--purple'),
    white: v('--text3'),
    brightBlack: v('--muted2'),
    brightRed: v('--ref'),
    brightGreen: v('--green'),
    brightYellow: v('--accent'),
    brightBlue: v('--blue'),
    brightMagenta: v('--purple'),
    brightWhite: v('--text'),
  }
  // 값이 없는 칸은 빼서 xterm 기본값을 쓰게 한다.
  return Object.fromEntries(Object.entries(theme).filter(([, x]) => x !== undefined)) as ITheme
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
  // 바깥 여백과 본문에 배경색을 두 번 칠하지 않는다.
  if (backgroundOpacity < 100 && theme.background) theme.background = theme.background.slice(0, 7) + '00'
  return theme
}
