import { useEffect, useState } from 'react'

/**
 * The height covered by the on-screen keyboard (px). The iOS keyboard covers the screen without shrinking it, so the app root shrinks by this much.
 * Used only at the root (App, MobileApp). If an inner pane subtracted it too, it would shrink twice.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    const v = window.visualViewport
    if (!v) return
    // Pinch zoom reduces height by the scale. Corrected so it is not mistaken for the keyboard.
    const measure = () =>
      setInset(Math.max(0, Math.round(window.innerHeight - v.height * v.scale - (v.scale > 1 ? 0 : v.offsetTop))))
    measure()
    v.addEventListener('resize', measure)
    v.addEventListener('scroll', measure)
    return () => {
      v.removeEventListener('resize', measure)
      v.removeEventListener('scroll', measure)
    }
  }, [])
  return inset
}

/** The app height without the keyboard. */
export const appHeight = (inset: number): string => (inset ? `calc(100dvh - ${inset}px)` : '100dvh')
