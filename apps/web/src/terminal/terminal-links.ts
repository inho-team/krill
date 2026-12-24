export function linkClick(event: MouseEvent) {
  const modified = navigator.platform.startsWith('Mac') ? event.metaKey : event.ctrlKey
  return modified && event.button === 0 && !event.altKey
}

/** 셸이 출력한 URL과 OSC 8 링크는 동일한 명시적 동작으로만 연다. */
export function openTerminalLink(event: MouseEvent, uri: string) {
  if (!linkClick(event) || !/^https?:\/\//i.test(uri)) return
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return
  }
  if (url.username || url.password) return
  event.preventDefault()
  window.open(url.href, '_blank', 'noopener,noreferrer')
}
