// Decides whether to unload my tabs not viewed for long from memory. The criteria follow Memory Saver in orca (MIT) (source: packages/orca-client/NOTICE.md).

/** When memory is very low, unload after being hidden for only this long (minutes). */
export const URGENT_MINUTES = 10
/** For a while after sound stops, the tab still counts as being listened to. */
export const RECENT_AUDIO_MS = 60_000

/** Whether free memory is in the state Chromium calls critical. If it cannot be read, treat it as not low. */
export function memoryCritical(
  platform: NodeJS.Platform,
  info: { free: number; fileBacked?: number; swapTotal: number; swapFree: number },
): boolean {
  const mib = 1024
  if (platform === 'darwin') return info.free + (info.fileBacked ?? Number.NaN) <= 800 * mib
  if (platform !== 'win32') return false
  // Windows runs short when it hits the commit limit, even with physical memory left.
  const commit = info.swapTotal > 0 && info.swapFree <= info.swapTotal ? info.swapFree : Number.POSITIVE_INFINITY
  return Math.min(info.free, commit) <= 400 * mib
}

/** Picks the tabs to unload now by hidden time (minutes). When urgent, adds only the single oldest one. */
export function dueToRest(hidden: ReadonlyMap<string, number>, hours: number, critical: boolean): string[] {
  if (hours <= 0) return []
  const old = [...hidden].sort((a, b) => b[1] - a[1])
  const due = old.filter(([, m]) => m >= hours * 60).map(([id]) => id)
  const urgent = critical ? old.find(([id, m]) => m >= URGENT_MINUTES && !due.includes(id)) : undefined
  return urgent ? [...due, urgent[0]] : due
}

/**
 * Whether there is half-typed input or a video in a small window. Runs where it does not mix with the page.
 * Passwords and hidden fields are sometimes filled automatically, but keeping the tab is better than losing input.
 */
export const BUSY_SCRIPT = `(() => {
  if (document.pictureInPictureElement) return true
  for (const e of document.querySelectorAll('input, textarea, select')) {
    if (e.type === 'hidden') continue
    if (e instanceof HTMLSelectElement) {
      const first = [...e.options].findIndex((o) => o.defaultSelected)
      if (!e.multiple && e.selectedIndex !== Math.max(first, 0)) return true
    } else if (e.type === 'checkbox' || e.type === 'radio') {
      if (e.checked !== e.defaultChecked) return true
    } else if (e.value !== e.defaultValue && e.type !== 'range' && e.type !== 'color') return true
  }
  return false
})()`
