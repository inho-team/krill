import { useEffect, useState, type RefObject } from 'react'

/**
 * Whether a menu or dialog covers the area. The browser page is drawn separately over the window and covers the web UI,
 * so the page must be detached when something overlapping opens. Dialogs dim what is behind, so they always count as covering.
 */
export function useCovered(area: RefObject<HTMLElement | null>, on: boolean): boolean {
  const [covered, setCovered] = useState(false)
  useEffect(() => {
    if (!on) return
    const check = () => {
      const a = area.current?.getBoundingClientRect()
      if (!a) return
      const over = (el: Element) => {
        // A page inside a popup window is not covered by that window.
        if (el.contains(area.current)) return false
        const b = el.getBoundingClientRect()
        return b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top
      }
      setCovered(
        document.querySelector('[role="dialog"], [role="alertdialog"][aria-modal="true"]') !== null ||
          [...document.querySelectorAll('[role="menu"], [role="alertdialog"], [data-over-page], [data-covers]')].some(
            over,
          ),
      )
    }
    const watch = new MutationObserver(check)
    watch.observe(document.body, { childList: true, subtree: true, attributeFilter: ['role', 'data-covers'] })
    check()
    return () => watch.disconnect()
  }, [area, on])
  return on && covered
}
