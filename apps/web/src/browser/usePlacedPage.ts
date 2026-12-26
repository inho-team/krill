import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useCovered } from './cover.js'

/** Does not wait if taking the still image takes too long. Meanwhile the menu is hidden behind the page. */
const CAPTURE_LIMIT_MS = 300
const NOTICE_GAP = 8

/**
 * Places the page in this pane. The desktop app draws the page separately over the window, so this reports the position.
 * Detaches it when a menu or dialog overlaps, and provides a still image to show meanwhile.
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

  // When something overlapping opens, takes the still image first and then detaches the page.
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
      // Notices stay until closed, so the page is not detached but shrunk just enough to show them.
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
