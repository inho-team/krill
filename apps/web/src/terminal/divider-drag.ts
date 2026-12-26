import type { Divider } from './pane-layout.js'

/** Reports the ratio while a divider is dragged. Returns a function that ends or cancels it. */
export function dragDivider(root: () => DOMRect | undefined, d: Divider, onRatio: (ratio: number) => void) {
  const horizontal = d.node.direction === 'right'
  const onMove = (e: PointerEvent) => {
    const rect = root()
    if (!rect) return
    const length = horizontal ? rect.width * d.box.w : rect.height * d.box.h
    if (length <= 0) return
    const pos = horizontal ? e.clientX - rect.left - rect.width * d.box.x : e.clientY - rect.top - rect.height * d.box.y
    const factor = Math.min(1, length / (d.minFirst + d.minSecond))
    onRatio(Math.min(Math.max(pos, d.minFirst * factor), length - d.minSecond * factor) / length)
  }
  const stop = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    document.body.style.cursor = ''
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', stop)
  window.addEventListener('pointercancel', stop)
  document.body.style.cursor = horizontal ? 'col-resize' : 'row-resize'
  return stop
}
