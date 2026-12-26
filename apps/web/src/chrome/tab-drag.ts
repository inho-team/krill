import { useSyncExternalStore } from 'react'

const ROOM = 'room:'
/** A channel dragged from the left list. It may not be a tab yet, so this stands in for a tab id. */
export const dragOfRoom = (roomId: string) => ROOM + roomId
export const roomOfDrag = (dragged: string) => (dragged.startsWith(ROOM) ? dragged.slice(ROOM.length) : undefined)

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
