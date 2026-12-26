import { useLayoutEffect, useRef, useState } from 'react'

/** Scrolls the selected tab into view only when the tab or the window size changes. */
export function useTabStrip(activeId: string | undefined, activeIndex: number, count: number) {
  const strip = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const overflow = edges.left || edges.right
  useLayoutEffect(() => {
    const el = strip.current
    if (!el) return
    function measure() {
      if (!el) return
      // Restores the full width as soon as every tab fits without the arrows (24px each) and More (30px).
      const fits = el.scrollWidth <= el.clientWidth + (overflow ? 48 + 30 : 0)
      const left = !fits && el.scrollLeft > 0.5
      const right = !fits && el.scrollWidth - el.clientWidth - el.scrollLeft > 0.5
      setEdges((old) => (old.left === left && old.right === right ? old : { left, right }))
    }
    function reveal() {
      if (!el) return
      const tab = el.querySelector<HTMLElement>('[data-active=true]')
      if (tab) {
        const box = tab.getBoundingClientRect()
        const bounds = el.getBoundingClientRect()
        if (box.left < bounds.left) el.scrollLeft += box.left - bounds.left
        else if (box.right > bounds.right) el.scrollLeft += box.right - bounds.right
      }
      measure()
    }
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || el.scrollWidth <= el.clientWidth) return
      e.preventDefault()
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1)
    }
    reveal()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(reveal)
    observer?.observe(el)
    el.addEventListener('scroll', measure)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer?.disconnect()
      el.removeEventListener('scroll', measure)
      el.removeEventListener('wheel', wheel)
    }
  }, [activeId, activeIndex, count, overflow])
  const scroll = (dir: number) => {
    const el = strip.current
    if (el) el.scrollLeft += dir * Math.max(94, el.clientWidth * 0.75)
  }
  return { strip, edges, overflow, scroll }
}
