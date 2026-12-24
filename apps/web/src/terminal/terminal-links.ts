export function linkClick(event: MouseEvent) {
  const modified = navigator.platform.startsWith('Mac') ? event.metaKey : event.ctrlKey
  return modified && event.button === 0 && !event.altKey
}

/** 열어도 되는 웹 주소. 계정이 든 주소는 화면에 보이는 곳과 다른 곳으로 갈 수 있어 열지 않는다. */
export function webLink(uri: string): string | undefined {
  const url = /^https?:\/\//i.test(uri) ? URL.parse(uri) : null
  return url && !url.username && !url.password ? url.href : undefined
}

/** 셸이 출력한 URL과 OSC 8 링크는 동일한 명시적 동작으로만 연다. Shift를 더하면 앱 안 브라우저에서 연다. */
export function openTerminalLink(event: MouseEvent, uri: string, inApp?: (url: string) => void) {
  const url = linkClick(event) ? webLink(uri) : undefined
  if (!url) return
  event.preventDefault()
  if (event.shiftKey && inApp) inApp(url)
  else window.open(url, '_blank', 'noopener,noreferrer')
}
