import { useLayoutEffect, useRef, useState } from 'react'

/** 탭을 바꾸거나 창 크기를 바꿀 때만 선택한 탭을 다시 보여 준다. */
export function useTabStrip(activeId: string | undefined, activeIndex: number, count: number) {
  const strip = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const overflow = edges.left || edges.right
  useLayoutEffect(() => {
    const el = strip.current
    if (!el) return
    function measure() {
      if (!el) return
      // 양쪽 화살표(각 24px)와 더보기(30px)를 빼면 모든 탭이 들어갈 때 바로 원래 너비로 돌린다.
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
