import type { Skin } from '@pitter/protocol'
import { savedSkin, saveSkin } from './device-prefs'

const heard = new Set<() => void>()
/** 첫 화면을 그리기 전에 읽어, 켤 때 다른 스킨이 잠깐 보이지 않는다. */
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
