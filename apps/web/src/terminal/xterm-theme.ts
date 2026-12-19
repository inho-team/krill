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
