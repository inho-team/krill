import { useRef } from 'react'
import { DEFAULT_WIDTHS, MIN_WIDTHS, type Side } from './panel-widths.js'

/** 고정된 패널과 가운데 사이의 손잡이. 끌거나 화살표 키로 폭을 바꾸고, 두 번 누르면 처음 폭으로 돌린다. */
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
        // 가운데에 그림 틀이나 터미널이 있어도 끄는 동안 움직임을 계속 받는다.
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
