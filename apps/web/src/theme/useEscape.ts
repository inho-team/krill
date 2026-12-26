import { useEffect, useRef } from 'react'

/** Windows stacked in opening order. Only the topmost receives Esc. */
const open: { current: () => void }[] = []

const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && !e.defaultPrevented) open.at(-1)?.current()
}

/** Closes with Esc while the window is open. If another is on top, only that one closes. */
export function useEscape(onClose: () => void): void {
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    if (open.length === 0) window.addEventListener('keydown', onKey)
    open.push(close)
    return () => {
      open.splice(open.lastIndexOf(close), 1)
      if (open.length === 0) window.removeEventListener('keydown', onKey)
    }
  }, [])
}
