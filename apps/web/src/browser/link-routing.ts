import type { DEFAULT_PREFERENCES } from '@pitter/protocol'
export type Source = 'terminal' | 'markdown'
export function safeWebAddress(raw: string) {
  if (
    !/^https?:\/\//i.test(raw) ||
    raw.includes('\\') ||
    Array.from(raw).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
  )
    return
  const url = URL.parse(raw)
  if (url && !url.username && !url.password) return url.href
}

export function resolveLink(
  e: Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  source: Source,
  s: typeof DEFAULT_PREFERENCES,
) {
  if (e.button !== 0 && e.button !== 1) return 'none'
  const behavior =
    e.button === 1
      ? source === 'terminal'
        ? s.terminalUrlMiddleClickBehavior
        : 'open'
      : e.ctrlKey || e.metaKey || e.shiftKey
        ? 'open'
        : s.terminalLinkClickBehavior
  if (behavior !== 'open') return behavior
  const internal = e.shiftKey ? s.openLinksInAppModifierInverts && !s.openLinksInApp : s.openLinksInApp
  return internal ? 'app' : 'system'
}
