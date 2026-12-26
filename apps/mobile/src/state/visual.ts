import type { AgentVisualPage } from '@pitter/protocol'
import type { Palette } from '../ui/tokens'

export type VisualPage = AgentVisualPage & { ok: true }

/** Applies the app's colors to the color names a visual uses (the same names as in the computer screen's table). */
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
 * Whether an address the visual asked to open is worth asking the person about.
 * Only web addresses are accepted, and for a visual with local images (isolated) only links the computer reported.
 */
export function canAskLink(page: Pick<VisualPage, 'isolated' | 'links'>, url: string): boolean {
  if (!/^https?:\/\/[^\s]+$/i.test(url) || url.length > 2000) return false
  return !page.isolated || page.links.includes(url)
}

/** Blocks addresses the visual's document tries to navigate to. Only the document first loaded and the frames inside it stay. */
export function mayLoad(r: { url: string; isTopFrame?: boolean }): boolean {
  return r.url === 'about:blank' || r.url === 'about:srcdoc' || r.isTopFrame === false
}
