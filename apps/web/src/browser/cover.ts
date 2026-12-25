import { useEffect, useState, type RefObject } from 'react'

/**
 * 메뉴나 대화 상자가 영역을 가리는지. 브라우저 페이지는 창 위에 따로 그려져 웹 UI를 덮으므로,
 * 겹치는 것이 열리면 페이지를 떼야 한다. 대화 상자는 뒤를 어둡게 하므로 늘 가리는 것으로 본다.
 */
export function useCovered(area: RefObject<HTMLElement | null>, on: boolean): boolean {
  const [covered, setCovered] = useState(false)
  useEffect(() => {
    if (!on) return
    const check = () => {
      const a = area.current?.getBoundingClientRect()
      if (!a) return
      const over = (el: Element) => {
        const b = el.getBoundingClientRect()
        return b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top
      }
      setCovered(
        document.querySelector('[role="dialog"], [role="alertdialog"][aria-modal="true"]') !== null ||
          [...document.querySelectorAll('[role="menu"], [role="alertdialog"], [data-over-page]')].some(over),
      )
    }
    const watch = new MutationObserver(check)
    watch.observe(document.body, { childList: true, subtree: true, attributeFilter: ['role'] })
    check()
    return () => watch.disconnect()
  }, [area, on])
  return on && covered
}
