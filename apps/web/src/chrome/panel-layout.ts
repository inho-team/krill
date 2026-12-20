import { useSyncExternalStore } from 'react'

export type PanelLayout = { left: 'docked' | 'drawer'; right: 'docked' | 'drawer' }

/** 왼쪽(260)을 고정해도 가운데가 640 이상 남는 폭. */
const LEFT_DOCKED = 900
/** 양쪽(260+340)을 고정해도 가운데가 560쯤 남는 폭. */
const BOTH_DOCKED = 1160

/** 창 폭으로 양옆 패널을 고정할지 서랍으로 열지 정한다(원격 동등화 설계 5절). */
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
