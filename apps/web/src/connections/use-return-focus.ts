import { useEffect, useState } from 'react'

/** Returns to the place before opening only when focus was lost because the dialog closed. */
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
