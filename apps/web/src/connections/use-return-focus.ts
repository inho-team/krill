import { useEffect, useState } from 'react'

/** 창이 닫히며 초점을 잃었을 때만 열기 전에 있던 자리로 돌린다. */
export function useReturnFocus(): void {
  const [from] = useState(() => document.activeElement)
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && from instanceof HTMLElement && from.isConnected) from.focus()
      })
    },
    [from],
  )
}
