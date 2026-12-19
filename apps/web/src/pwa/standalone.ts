/** 홈 화면에 추가한 앱(단독 창)으로 열렸는지. iOS는 navigator.standalone을 쓴다. */
export function isStandalone(): boolean {
  return (
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

/** iPhone·iPad인지. iPadOS Safari는 맥 UA를 보내므로 터치 지점 수로 가른다. */
export function isIOS(ua: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)
}
