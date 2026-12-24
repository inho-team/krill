import type { AgentVisualPage } from '@pitter/protocol'
import type { Palette } from '../ui/tokens'

export type VisualPage = AgentVisualPage & { ok: true }

/** 그림이 쓰는 색 이름에 앱의 색을 입힌다(컴퓨터 화면의 표와 같은 이름). */
export function visualTheme(
  colors: Palette,
  light: boolean,
): { colorScheme: 'light' | 'dark'; tokens: Record<string, string> } {
  return {
    colorScheme: light ? 'light' : 'dark',
    tokens: {
      '--background': colors.canvas,
      '--foreground': colors.strong,
      '--card': colors.card,
      '--card-foreground': colors.strong,
      '--popover': colors.raised,
      '--popover-foreground': colors.strong,
      '--primary': colors.accentFill,
      '--primary-foreground': colors.accentOn,
      '--secondary': colors.control,
      '--secondary-foreground': colors.strong,
      '--muted': colors.raised,
      '--muted-foreground': colors.muted,
      '--accent': colors.control,
      '--accent-foreground': colors.strong,
      '--destructive': colors.need,
      '--destructive-foreground': colors.canvas,
      '--border': colors.lineSubtle,
      '--input': colors.lineControl,
      '--ring': colors.accentFill,
      '--chart-1': colors.work,
      '--chart-2': colors.done,
      '--chart-3': colors.accentFill,
      '--chart-4': colors.codeKeyword,
      '--chart-5': colors.codeNumber,
      '--radius': '8px',
      '--font-sans': 'system-ui, sans-serif',
      '--font-mono': 'ui-monospace, Menlo, monospace',
    },
  }
}

/**
 * 그림이 열어 달라고 한 주소를 사람에게 물어볼 만한가.
 * 웹 주소만 받고, 로컬 그림이 든 그림(isolated)은 컴퓨터가 알려 준 링크만 받는다.
 */
export function canAskLink(page: Pick<VisualPage, 'isolated' | 'links'>, url: string): boolean {
  if (!/^https?:\/\/[^\s]+$/i.test(url) || url.length > 2000) return false
  return !page.isolated || page.links.includes(url)
}

/** 그림 문서가 스스로 옮겨 가려는 주소를 막는다. 처음 띄운 문서와 그 안의 틀만 둔다. */
export function mayLoad(r: { url: string; isTopFrame?: boolean }): boolean {
  return r.url === 'about:blank' || r.url === 'about:srcdoc' || r.isTopFrame === false
}
