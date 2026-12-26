import { useRef } from 'react'
import { DEFAULT_WIDTHS, MIN_WIDTHS, type Side } from './panel-widths.js'

/** The handle between a pinned panel and the center. Drag it or use the arrow keys to change the width; double-click to restore the initial width. */
export function PanelGrip(p: { side: Side; label: string; width: number; max: number; onResize(w: number): void }) {
  const from = useRef<{ x: number; width: number } | undefined>(undefined)
  const sign = p.side === 'left' ? 1 : -1
  const end = () => {
    from.current = undefined
    document.body.style.cursor = ''
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={p.label}
      aria-valuenow={p.width}
      aria-valuemin={MIN_WIDTHS[p.side]}
      aria-valuemax={p.max}
      tabIndex={0}
      className="panel-grip"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        // Keeps receiving movement while dragging, even over an image frame or terminal in the center.
        e.currentTarget.setPointerCapture?.(e.pointerId)
        from.current = { x: e.clientX, width: p.width }
        document.body.style.cursor = 'col-resize'
      }}
      onPointerMove={(e) => {
        if (from.current) p.onResize(from.current.width + sign * (e.clientX - from.current.x))
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => p.onResize(DEFAULT_WIDTHS[p.side])}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        p.onResize(p.width + (e.key === 'ArrowRight' ? sign : -sign) * 16)
      }}
    />
  )
}
