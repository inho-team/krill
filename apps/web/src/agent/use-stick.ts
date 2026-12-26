import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'

// Auto-scroll resumes only at the very bottom, and the button stays hidden when scrolled up by just a line or two.
const FOLLOW_PX = 4
const JUMP_PX = 48
const distance = (el: HTMLElement) => Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight)

export type Stick = {
  showJump: boolean
  onScroll(): void
  restore(top: number): void
  /** Scrolls to the bottom when sticking to it. */
  revealMarker(): void
  settle(): void
  /** Sticks to the bottom from now on (when a message was sent). */
  follow(): void
}

/**
 * What counts as the line being read: the first paragraph or image whose top edge is inside the view.
 * Picking an image with its top cut off would push the text below when it grows late, so that is used only when nothing is fully visible.
 */
function firstVisible(list: Element, top: number, bottom: number): Element | undefined {
  let cut: Element | undefined
  // Looks for a paragraph starting from the first of the stacked rows that overlaps the top edge.
  const rows = list.children
  let lo = 0,
    hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (rows[mid]!.getBoundingClientRect().bottom <= top) lo = mid + 1
    else hi = mid
  }
  for (let i = lo; i < rows.length; i++) {
    const item = rows[i]!
    const box = item.getBoundingClientRect()
    if (box.bottom <= top) continue
    if (box.top >= bottom) break
    if (item.hasAttribute('data-virtual-rows')) {
      const row = firstVisible(item, top, bottom)
      if (row) return row
      continue
    }
    const lines = item.querySelectorAll('.md > *, figure')
    for (const el of lines.length ? lines : [item]) {
      const at = el.getBoundingClientRect()
      if (at.bottom <= top) continue
      if (at.top >= top && at.top < bottom) return el
      cut ??= el
    }
  }
  return cut
}

/**
 * At the bottom, stays at the bottom as content grows; while reading above, keeps the line being read in place.
 * Used with the browser's own correction off (overflow-anchor: none on the scroller). WebKit skips its correction when several images grow together.
 */
export function useStick(
  scrollerRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  mounted = true,
): Stick {
  const [showJump, setShowJump] = useState(false)
  const stuck = useRef(true)
  const lastTop = useRef(0)
  const lastHeight = useRef(0)
  const anchor = useRef<{ el: Element; offset: number }>(undefined)

  const settle = useCallback(() => {
    const view = scrollerRef.current
    if (!view || !stuck.current) return
    lastHeight.current = view.clientHeight
    view.scrollTop = view.scrollHeight
    lastTop.current = view.scrollTop
  }, [scrollerRef])

  /** If the line being read moved more than the scroll did, moves back by the difference and remembers the first line now visible. */
  const keep = useCallback(() => {
    const view = scrollerRef.current
    const list = contentRef.current
    // Positions cannot be measured in a hidden tab.
    if (!view || !list || view.clientHeight === 0) return
    const { top, bottom } = view.getBoundingClientRect()
    const old = anchor.current
    if (old?.el.isConnected) {
      const row = old.el.closest('[data-virtual-rows] > [data-index]')
      const expected = old.offset - (row ? 0 : view.scrollTop - lastTop.current)
      const shift = old.el.getBoundingClientRect().top - (row?.getBoundingClientRect().top ?? top) - expected
      if (Math.abs(shift) >= 1) view.scrollTop += shift
    }
    const el = firstVisible(list, top, bottom)
    const row = el?.closest('[data-virtual-rows] > [data-index]')
    anchor.current = el && { el, offset: el.getBoundingClientRect().top - (row?.getBoundingClientRect().top ?? top) }
    lastTop.current = view.scrollTop
    setShowJump(distance(view) > JUMP_PX)
  }, [scrollerRef, contentRef])

  const onScroll = useCallback(() => {
    const view = scrollerRef.current
    if (!view || !view.clientHeight) return
    // When a menu turns into an editor, the browser reduces scrollTop in the intermediate layout.
    // This event arrives before ResizeObserver and must not stop following the bottom.
    if (stuck.current && lastHeight.current && lastHeight.current !== view.clientHeight) {
      settle()
      return
    }
    lastHeight.current = view.clientHeight
    const was = stuck.current
    if (distance(view) <= FOLLOW_PX && view.scrollTop >= lastTop.current) stuck.current = true
    // If the content grows first and this event arrives late, it looks far from the bottom. Only an upward scroll counts as the user letting go.
    else if (distance(view) > FOLLOW_PX && view.scrollTop < lastTop.current) stuck.current = false
    if (stuck.current) {
      setShowJump(false)
      lastTop.current = view.scrollTop
    } else {
      if (was) anchor.current = undefined
      keep()
    }
  }, [scrollerRef, keep, settle])

  // A new scroller has no previous scrollTop, so onScroll alone cannot detect reading mode.
  const restore = useCallback(
    (top: number) => {
      const view = scrollerRef.current
      if (!view) return
      anchor.current = undefined
      // WebKit drops the fraction, so errors add up each time the same position is restored.
      view.scrollTop = Math.round(top)
      lastTop.current = view.scrollTop
      lastHeight.current = view.clientHeight
      stuck.current = distance(view) <= FOLLOW_PX
      keep()
    },
    [scrollerRef, keep],
  )

  const revealMarker = useCallback(() => {
    const view = scrollerRef.current
    const marker = contentRef.current?.querySelector('[data-new-messages]')
    if (!stuck.current || !view || !marker || !view.clientHeight) return
    view.scrollTop += marker.getBoundingClientRect().top - view.getBoundingClientRect().top - 12
    onScroll()
  }, [contentRef, scrollerRef, onScroll])
  const follow = useCallback(() => {
    stuck.current = true
    setShowJump(false)
  }, [])

  useEffect(() => {
    if (!mounted || !contentRef.current || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(() => (stuck.current ? settle() : keep()))
    observer.observe(contentRef.current)
    // The visible area shrinks when the card above the input grows or the keyboard opens.
    if (scrollerRef.current) observer.observe(scrollerRef.current)
    return () => observer.disconnect()
  }, [scrollerRef, contentRef, settle, keep, mounted])

  return useMemo(
    () => ({ showJump, onScroll, settle, follow, revealMarker, restore }),
    [showJump, onScroll, settle, follow, revealMarker, restore],
  )
}
