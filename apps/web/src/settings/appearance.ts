import type { HostSummary, HostUsage, PitterSettings } from '@pitter/protocol'

/** 테마·강조색을 화면 뿌리(html)에 건다. .kr 토큰은 --pitter-accent를 읽는다. */
export function applyAppearance(root: HTMLElement, s: PitterSettings, prefersLight: boolean): void {
  const light = s.theme === 'light' || (s.theme === 'system' && prefersLight)
  root.classList.toggle('reduce-effects', s.reduceVisualEffects)
  root.classList.toggle('light', light)
  // 설치한 앱(PWA)의 상태 표시줄 색도 테마를 따른다.
  root.ownerDocument.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#FAFAF8' : '#272727')
  root.style.setProperty('--pitter-accent', s.accent)
  if (s.appFontFamily === 'default') root.style.removeProperty('--app-family')
  else root.style.setProperty('--app-family', s.appFontFamily + ', system-ui, sans-serif')
  root.style.setProperty('--app-size', s.appFontSize + 'px')
  root.style.setProperty('--code-smoothing', s.codeFontSmoothing === 'native' ? 'auto' : 'antialiased')
  const delta = s.nativeChatContrast - 100
  const mix = 88 + (delta * (delta >= 0 ? 12 : light ? 24 : 32)) / 50
  root.style.setProperty('--chat-body-mix', mix + '%')
  root.style.setProperty('--chat-code-size', s.nativeChatCodeFontSize + 'px')
}

export function terminalFontOf(
  s: PitterSettings,
  platform = navigator.platform,
): { fontFamily: string; fontSize: number } {
  const base = "'JetBrains Mono', ui-monospace, monospace"
  const system = platform.startsWith('Win')
    ? "'Cascadia Mono', Consolas"
    : platform.startsWith('Linux')
      ? "'DejaVu Sans Mono', 'Liberation Mono'"
      : "'SF Mono', Menlo, Monaco"
  return {
    fontFamily:
      s.terminalFont === 'system'
        ? system + ', ' + base
        : s.terminalFont === 'jetbrains'
          ? base
          : (s.terminalFont === 'd2coding' ? 'D2Coding' : s.terminalFont) + ', ' + base,
    fontSize: s.terminalSize,
  }
}

/** 막대 색(4.9절): 80% 이상 빨강, 60% 이상 강조색, 그 밑 초록. */
export function barColor(pct: number): string {
  return pct >= 80 ? '#F2685E' : pct >= 60 ? 'var(--accent)' : 'var(--green)'
}

export const clampPercent = (pct: number): number => Math.min(100, Math.max(0, Math.round(pct)))

/** 상태 표시줄이 보여 줄 기기: 이 컴퓨터, 없거나 못 읽었으면 처음 연결된 기기. */
export function primaryUsage(hosts: HostSummary[], byHost: Record<string, HostUsage | Error>): HostUsage | undefined {
  const ok = (h: HostSummary) => {
    const u = byHost[h.id]
    return u && !(u instanceof Error) ? u : undefined
  }
  const local = hosts.find((h) => h.isLocal)
  return (local && ok(local)) ?? hosts.map(ok).find((u) => u !== undefined)
}

export const FONTS: { font: PitterSettings['terminalFont']; label: string }[] = [
  { font: 'system', label: 'System' },
  { font: 'jetbrains', label: 'JetBrains Mono' },
  { font: 'd2coding', label: 'D2Coding' },
  { font: 'Menlo', label: 'Menlo' },
  { font: 'Consolas', label: 'Consolas' },
  { font: 'monospace', label: 'monospace' },
]

export function chatFontOf(settings: PitterSettings, mobile = false) {
  if (settings.nativeChatMatchTerminalInterface) return terminalFontOf(settings)
  const family = settings.nativeChatFontFamily
  return {
    fontFamily:
      family === 'terminal'
        ? terminalFontOf(settings).fontFamily
        : family === 'default'
          ? "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif"
          : family + ', system-ui, sans-serif',
    fontSize: mobile ? Math.max(14, settings.nativeChatFontSize) : settings.nativeChatFontSize,
  }
}
