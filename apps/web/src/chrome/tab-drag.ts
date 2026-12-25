import { useSyncExternalStore } from 'react'

// 끌고 있는 탭. 끄는 동안 dataTransfer의 값은 읽을 수 없어 따로 둔다.
let dragged: string | undefined
const listeners = new Set<() => void>()

export const draggedTab = () => dragged
export function setDraggedTab(id: string | undefined): void {
  if (dragged === id) return
  dragged = id
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const useDraggedTab = () => useSyncExternalStore(subscribe, draggedTab)
