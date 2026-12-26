import { useLayoutEffect, useRef, useState } from 'react'
import './dock.css'

/** Shrinks the queue, the composer, then the request cards, to leave 72px for the conversation. */
export function useDockFit(hasPrompts: boolean) {
  const dock = useRef<HTMLDivElement>(null)
  const [tight, setTight] = useState(false)
  useLayoutEffect(() => {
    const el = dock.current
    const pane = el?.parentElement
    if (!el || !pane || !hasPrompts || typeof ResizeObserver === 'undefined') return
    let frame = 0
    const fit = () => {
      if (!pane.clientHeight) return
      const transcript = pane.querySelector<HTMLElement>('.transcript-viewport')
      const available = (transcript?.clientHeight ?? 0) + el.clientHeight - 72
      const queue = el.querySelector('[data-auto-fold]')
      // A collapsed list must also be measured at its original height, so it can expand again when the window grows.
      const prompts = el.querySelector<HTMLElement>('.approval-dock')
      const top = prompts?.scrollTop ?? 0
      const dockTop = el.scrollTop
      el.dataset.fit = 'measure'
      const fold = !!queue && el.offsetHeight > available
      if (fold) el.dataset.fit = 'queue'
      const cap = el.offsetHeight > available
      el.dataset.fit = cap ? 'composer' : fold ? 'queue' : ''
      if (top && prompts) prompts.scrollTop = top
      if (dockTop) el.scrollTop = dockTop
      setTight(fold)
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fit)
    }
    const resize = new ResizeObserver(schedule)
    const observe = () => {
      resize.disconnect()
      resize.observe(pane)
      for (const child of el.querySelectorAll(':scope > *, .approval-dock > *')) resize.observe(child)
      schedule()
    }
    const changes = new MutationObserver(observe)
    changes.observe(el, { childList: true, subtree: true, attributeFilter: ['data-auto-fold'] })
    // An input already at its maximum height may get no resize notification even when the text shrinks.
    el.addEventListener('input', schedule)
    observe()
    fit()
    return () => {
      cancelAnimationFrame(frame)
      changes.disconnect()
      resize.disconnect()
      el.removeEventListener('input', schedule)
      delete el.dataset.fit
    }
  }, [hasPrompts])
  return { dock, tight: hasPrompts && tight }
}
