import type { HostSummary, HostUsage, PitterSettings } from '@pitter/protocol'

/** 테마·강조색을 화면 뿌리(html)에 건다. .kr 토큰은 --pitter-accent를 읽는다. */
export function applyAppearance(root: HTMLElement, s: PitterSettings, prefersLight: boolean): void {
  const light = s.theme === 'light' || (s.theme === 'system' && prefersLight)
  root.classList.toggle('light', light)
  // 설치한 앱(PWA)의 상태 표시줄 색도 테마를 따른다.
  root.ownerDocument.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#FAFAF8' : '#272727')
  root.style.setProperty('--pitter-accent', s.accent)
}

const systemFallbacks = [
  'SF Mono',
  'Menlo',
  'Monaco',
  'Cascadia Mono',
  'Consolas',
  'DejaVu Sans Mono',
  'Liberation Mono',
  'Symbols Nerd Font Mono',
  'MesloLGS Nerd Font',
  'JetBrainsMono Nerd Font',
  'Hack Nerd Font',
  'monospace',
]

export function terminalFontOf(
  s: PitterSettings,
  platform = navigator.platform,
): { fontFamily: string; fontSize: number } {
  const base = "'JetBrains Mono', ui-monospace, monospace"
  // WebKit에서는 대체 글꼴의 순서가 한글과 전각 문장 부호의 모양에도 영향을 준다.
  const primary = platform.startsWith('Win')
    ? 'Cascadia Mono'
    : platform.startsWith('Linux')
      ? 'DejaVu Sans Mono'
      : 'SF Mono'
  const first = primary === 'Cascadia Mono' ? [primary, 'Consolas'] : [primary]
  const system = [...first, ...systemFallbacks.filter((name) => !first.includes(name))]
    .map((name) => (name.includes(' ') ? `'${name}'` : name))
    .join(', ')
  const family = s.terminalFont === 'system' ? system : s.terminalFont === 'd2coding' ? 'D2Coding, ' + base : base
  return { fontFamily: family, fontSize: s.terminalSize }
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
