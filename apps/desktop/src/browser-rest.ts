// 오래 보지 않은 내 탭을 메모리에서 내릴지 정한다. 기준은 orca(MIT)의 Memory Saver를 따른다(출처: packages/orca-client/NOTICE.md).

/** 메모리가 매우 모자라면 이만큼만 가려져 있어도 내린다(분). */
export const URGENT_MINUTES = 10
/** 소리가 멎은 뒤에도 잠깐은 듣던 탭으로 본다. */
export const RECENT_AUDIO_MS = 60_000

/** 남은 메모리가 Chromium이 말하는 '매우 모자란' 상태인지. 읽지 못하면 모자라지 않은 것으로 본다. */
export function memoryCritical(
  platform: NodeJS.Platform,
  info: { free: number; fileBacked?: number; swapTotal: number; swapFree: number },
): boolean {
  const mib = 1024
  if (platform === 'darwin') return info.free + (info.fileBacked ?? Number.NaN) <= 800 * mib
  if (platform !== 'win32') return false
  // Windows는 실제 메모리가 남아도 커밋 한도에 닿으면 모자란다.
  const commit = info.swapTotal > 0 && info.swapFree <= info.swapTotal ? info.swapFree : Number.POSITIVE_INFINITY
  return Math.min(info.free, commit) <= 400 * mib
}

/** 가려진 시간(분)으로 이번에 내릴 탭을 고른다. 급할 때는 가장 오래된 것 하나만 더한다. */
export function dueToRest(hidden: ReadonlyMap<string, number>, hours: number, critical: boolean): string[] {
  if (hours <= 0) return []
  const old = [...hidden].sort((a, b) => b[1] - a[1])
  const due = old.filter(([, m]) => m >= hours * 60).map(([id]) => id)
  const urgent = critical ? old.find(([id, m]) => m >= URGENT_MINUTES && !due.includes(id)) : undefined
  return urgent ? [...due, urgent[0]] : due
}

/**
 * 적다 만 것이나 작은 창으로 보는 영상이 있는지. 페이지와 섞이지 않는 곳에서 실행한다.
 * 비밀번호와 숨은 칸은 자동으로 채워지기도 하지만, 잃는 것보다 남기는 쪽이 낫다.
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
