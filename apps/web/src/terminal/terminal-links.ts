import type { PitterSettings } from '@pitter/protocol'

export function linkClick(event: MouseEvent) {
  const modified = navigator.platform.startsWith('Mac') ? event.metaKey : event.ctrlKey
  return modified && event.button === 0 && !event.altKey
}

export function browserUrl(uri: string) {
  if (!/^https?:\/\//i.test(uri) || /[\r\n\t]/.test(uri)) return
  try {
    const url = new URL(uri)
    if (!url.username && !url.password) return url.href
  } catch {
    return
  }
}

export function openBrowserUrl(uri: string) {
  const url = browserUrl(uri)
  if (url) window.open(url, '_blank', 'noopener,noreferrer')
}

export function terminalClick(event: MouseEvent, plain: PitterSettings['terminalLinkClickBehavior'], web: boolean) {
  if (linkClick(event)) return 'open'
  if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return 'none'
  if (event.button === 1 && web) return 'open'
  return event.button === 0 ? plain : 'none'
}
