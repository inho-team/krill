import { useEffect, useRef } from 'react'

/** 열린 순서로 쌓은 창. 맨 위 창만 Esc를 받는다. */
const open: { current: () => void }[] = []

const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && !e.defaultPrevented) open.at(-1)?.current()
}

/** 창이 떠 있는 동안 Esc로 닫는다. 위에 다른 창이 있으면 그 창만 닫힌다. */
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
