import type { Skin } from '@pitter/protocol'
import { savedSkin, saveSkin } from './device-prefs'

const heard = new Set<() => void>()
/** Read before the first screen is drawn, so another skin does not flash at startup. */
let now = savedSkin()

export const skin = {
  get: () => now,
  subscribe(hear: () => void) {
    heard.add(hear)
    return () => void heard.delete(hear)
  },
  pick(next: Skin) {
    if (next === now) return
    saveSkin(next)
    now = next
    for (const hear of heard) hear()
  },
}
