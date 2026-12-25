import { useLayoutEffect, useRef, useState } from 'react'
import './dock.css'

/** 대화에 72px을 남기도록 대기열, 작성창, 요청 카드 순으로 줄인다. */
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
      // 접힌 목록도 원래 높이로 측정해야 창을 늘렸을 때 다시 펼칠 수 있다.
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
    // 이미 최대 높이에 닿은 입력란은 글이 줄어도 크기 변경 알림이 오지 않을 수 있다.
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
