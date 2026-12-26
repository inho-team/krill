import { useSyncExternalStore } from 'react'

export type PanelLayout = { left: 'docked' | 'drawer'; right: 'docked' | 'drawer' }

/** The width at which the center keeps at least 640 with the left (260) pinned. */
const LEFT_DOCKED = 900
/** The width at which the center keeps about 560 with both sides (260+340) pinned. */
const BOTH_DOCKED = 1160

/** Decides from the window width whether to pin the side panels or open them as drawers (remote parity design section 5). */
export function panelLayoutFor(width: number): PanelLayout {
  return { left: width >= LEFT_DOCKED ? 'docked' : 'drawer', right: width >= BOTH_DOCKED ? 'docked' : 'drawer' }
}

const subscribe = (cb: () => void) => {
  window.addEventListener('resize', cb)
  return () => window.removeEventListener('resize', cb)
}

export function usePanelLayout(): PanelLayout {
  return panelLayoutFor(useSyncExternalStore(subscribe, () => window.innerWidth))
}
