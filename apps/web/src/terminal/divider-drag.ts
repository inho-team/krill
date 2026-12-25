import type { Divider } from './pane-layout.js'

/** 나눈 선을 끄는 동안 비율을 알린다. 끝내거나 그만두는 함수를 돌려준다. */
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
