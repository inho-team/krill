import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useCovered } from './cover.js'

/** 정지 화면을 찍는 데 너무 오래 걸리면 기다리지 않는다. 그동안 메뉴가 페이지 뒤에 가려진다. */
const CAPTURE_LIMIT_MS = 300
const NOTICE_GAP = 8

/**
 * 페이지를 이 칸에 놓는다. 페이지는 데스크톱 앱이 창 위에 따로 그리므로 여기서는 자리를 알린다.
 * 메뉴나 대화 상자가 겹치면 떼고, 그동안 보일 정지 화면을 준다.
 */
export function usePlacedPage(
  pageId: string | undefined,
  show: boolean,
): { area: RefObject<HTMLDivElement | null>; still: string | undefined } {
  const area = useRef<HTMLDivElement>(null)
  const [still, setStill] = useState<string>()
  const on = show && pageId !== undefined
  const covered = useCovered(area, on)
  const placed = on && !(covered && still !== undefined)

  // 겹치는 것이 열리면 정지 화면을 먼저 찍고 페이지를 뗀다.
  useEffect(() => {
    if (!covered || pageId === undefined) return
    let off = false
    const shot = window.pitter?.browser?.capture(pageId) ?? Promise.resolve('')
    const limit = new Promise<string>((r) => setTimeout(r, CAPTURE_LIMIT_MS, ''))
    void Promise.race([shot.catch(() => ''), limit]).then((url) => !off && setStill(url))
    return () => {
      off = true
      setStill(undefined)
    }
  }, [covered, pageId])

  useLayoutEffect(() => {
    const el = area.current
    const bridge = window.pitter?.browser
    if (!placed || pageId === undefined || !el || !bridge) return
    let last = ''
    const place = () => {
      const { x, y, width, height, right, bottom } = el.getBoundingClientRect()
      // 알림은 닫을 때까지 남으므로 페이지를 떼지 않고, 알림이 보일 만큼만 줄인다.
      const notice = document.querySelector('[data-rect=notices]')?.getBoundingClientRect()
      const over = notice && notice.left < right && notice.right > x && notice.top < bottom && notice.bottom > y
      const bounds = { x, y, width, height: over ? Math.max(0, notice.top - NOTICE_GAP - y) : height }
      const key = JSON.stringify(bounds)
      if (key === last) return
      last = key
      bridge.place(pageId, bounds)
    }
    place()
    const size = new ResizeObserver(place)
    size.observe(el)
    const notices = new MutationObserver(place)
    notices.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', place)
    return () => {
      size.disconnect()
      notices.disconnect()
      window.removeEventListener('resize', place)
      bridge.place(pageId, null)
    }
  }, [placed, pageId])

  return { area, still: on ? still : undefined }
}
