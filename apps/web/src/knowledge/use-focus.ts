import { useEffect, useState, type KeyboardEvent, type RefObject } from 'react'

/** 닫으며 초점을 잃었을 때만 돌린다. 그사이 사용자가 누른 곳에서 빼앗지 않는다. */
export function focusBack(to: Element | null): void {
  if (document.activeElement && document.activeElement !== document.body) return
  if (to instanceof HTMLElement && to.isConnected) to.focus()
  // 지운 자료의 단추처럼 돌아갈 곳이 사라졌으면 뒤의 창에 둔다.
  else document.querySelector<HTMLElement>('.kn-dialog')?.focus()
}

/** 창이 닫히면 열기 전에 있던 자리로 초점을 돌린다. */
export function useReturnFocus(root: RefObject<HTMLElement | null>): void {
  // 그릴 때 읽는다. 창이 열리면 뒤의 화면이 초점을 잃는다.
  const [from] = useState(() => document.activeElement)
  useEffect(() => {
    const el = root.current
    return () =>
      void requestAnimationFrame(() => {
        // 개발 모드에서는 붙인 채로 한 번 정리한다.
        if (!el?.isConnected) focusBack(from)
      })
  }, [root, from])
}

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex="0"]'

/** 맨 위 창 안에서만 Tab이 돈다. */
export function trapTab(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return
  const dialog = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1)
  const all = [...(dialog?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter(
    (el) => !el.matches(':disabled') && (el.checkVisibility?.() ?? true),
  )
  const edge = e.shiftKey ? all[0] : all.at(-1)
  const inside = dialog?.contains(document.activeElement)
  if (!all.length || (inside && document.activeElement !== edge)) return
  e.preventDefault()
  ;(e.shiftKey ? all.at(-1) : all[0])?.focus()
}
