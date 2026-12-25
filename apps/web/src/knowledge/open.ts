import { useSyncExternalStore } from 'react'

// 지식 창은 창의 폭에 따라 바뀌는 화면(App, MobileApp) 밖에 있다. 어느 화면에서나 이것으로 연다.
let open = false
const listeners = new Set<() => void>()
const set = (next: boolean) => {
  open = next
  for (const l of listeners) l()
}

export const openKnowledge = () => set(true)
export const closeKnowledge = () => set(false)
export const useKnowledgeOpen = () =>
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
    () => open,
  )
