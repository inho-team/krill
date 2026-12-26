import { useSyncExternalStore } from 'react'

// The tab being dragged. dataTransfer values cannot be read during a drag, so it is kept separately.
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
