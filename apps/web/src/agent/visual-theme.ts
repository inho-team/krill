import type { VisualTheme } from '@pitter/orca-client/visual-frame'

/** 그림이 쓰는 색 이름 → Pitter 토큰. */
const TOKENS: Record<string, string> = {
  '--background': '--bg',
  '--foreground': '--text',
  '--card': '--surface',
  '--card-foreground': '--text',
  '--popover': '--menu',
  '--popover-foreground': '--text',
  '--primary': '--accent-fill',
  '--primary-foreground': '--accent-on',
  '--secondary': '--hover',
  '--secondary-foreground': '--text',
  '--muted': '--panel',
  '--muted-foreground': '--muted',
  '--accent': '--active',
  '--accent-foreground': '--text',
  '--destructive': '--redtext',
  '--destructive-foreground': '--bg',
  '--border': '--line2',
  '--input': '--line3',
  '--ring': '--accent',
  '--chart-1': '--blue',
  '--chart-2': '--green',
  '--chart-3': '--accent',
  '--chart-4': '--purple',
  '--chart-5': '--ref',
}

/** 요소 자리의 지금 Pitter 테마. */
export function readVisualTheme(el: Element): VisualTheme {
  const style = getComputedStyle(el)
  const tokens: Record<string, string> = {
    '--radius': '8px',
    '--font-sans': style.fontFamily || 'system-ui, sans-serif',
    '--font-mono': "'JetBrains Mono', ui-monospace, monospace",
  }
  for (const [name, from] of Object.entries(TOKENS)) {
    const value = style.getPropertyValue(from).trim()
    if (value) tokens[name] = value
  }
  return { colorScheme: document.documentElement.classList.contains('light') ? 'light' : 'dark', tokens }
}

/** 설정에서 테마나 스킨을 바꾸면 부른다(html의 class와 data-skin이 바뀐다). */
export function onThemeChange(run: () => void): () => void {
  const observer = new MutationObserver(run)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-skin'] })
  return () => observer.disconnect()
}
