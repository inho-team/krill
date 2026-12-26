import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'

type Point = { x: number; y: number }

// 1 is the size that fits the screen. Very large originals can be zoomed to actual size even past 8x.
export function useImageZoom(
  stage: RefObject<HTMLElement | null>,
  photo: RefObject<HTMLImageElement | null>,
  fit: number,
) {
  const [zoom, setZoom] = useState(1)
  const anchor = useRef<{ point: Point; fraction: Point } | undefined>(undefined)
  const change = useCallback(
    (factor: number | null, client?: Point) => {
      const box = stage.current?.getBoundingClientRect()
      const image = photo.current?.getBoundingClientRect()
      if (!box || !image?.width || !image.height || !fit) return
      const x = client?.x ?? box.left + box.width / 2
      const y = client?.y ?? box.top + box.height / 2
      anchor.current = {
        point: { x: x - box.left, y: y - box.top },
        fraction: { x: (x - image.left) / image.width, y: (y - image.top) / image.height },
      }
      setZoom((z) => {
        if (factor === null) {
          if (z !== 1) return 1
          return fit === 1 ? 2 : 1 / fit
        }
        const next = Math.max(0.25, Math.min(Math.max(8, 1 / fit), z * factor))
        return Math.abs(next - 1) < 0.001 ? 1 : next
      })
    },
    [stage, photo, fit],
  )
  useLayoutEffect(() => {
    const target = anchor.current
    anchor.current = undefined
    const image = photo.current?.getBoundingClientRect()
    if (target && image)
      stage.current?.scrollTo(
        target.fraction.x * image.width - target.point.x,
        target.fraction.y * image.height - target.point.y,
      )
  }, [zoom, stage, photo])
  useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 800 : 1)
      change(Math.exp(-Math.max(-100, Math.min(100, pixels)) / 150), { x: e.clientX, y: e.clientY })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [stage, change])
  const reset = () => {
    anchor.current = undefined
    setZoom(1)
    stage.current?.scrollTo(0, 0)
  }
  return { zoom, change, reset }
}
