/** Whether it was opened as an app added to the home screen (standalone window). iOS uses navigator.standalone. */
export function isStandalone(): boolean {
  return (
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

/** Whether it is an iPhone or iPad. iPadOS Safari sends a Mac UA, so it is told apart by the number of touch points. */
export function isIOS(ua: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)
}
