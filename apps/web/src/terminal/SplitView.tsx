import { useEffect, useRef, useState, type ReactNode } from 'react'
import { shownPane, type Pane, type TerminalTab } from '../api/store.js'
import { layoutOf, locate, replaceNode, type Divider, type Layout } from './pane-layout.js'
export { MIN_PANE } from './pane-layout.js'

type Props = {
  tab: TerminalTab
  onResize(sizes: number[], layout: Layout): void
  onSelect?(pane: Pane): void
  renderPane(pane: Pane, selected: boolean): ReactNode
}
const pct = (fraction: number) => fraction * 100 + '%'

export function SplitView({ tab, onResize, onSelect, renderPane }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const cancel = useRef<() => void>(undefined)
  useEffect(() => () => cancel.current?.(), [tab.panes])
  const [local, setLocal] = useState<{ id: string; count: number }>()
  const selected =
    (!onSelect && local?.count === tab.panes.length ? tab.panes.find((p) => p.terminalId === local.id) : undefined) ??
    shownPane(tab)
  const layout = layoutOf(tab)
  const { panes, dividers } = locate(layout)
  const resize = (d: Divider, ratio: number) => {
    const tree = replaceNode(layout, d.node, { ...d.node, ratio })
    const positions = locate(tree).panes
    onResize(
      tab.panes.map((p) => {
        const box = positions.get(p.terminalId)!
        return box.w * box.h
      }),
      tree,
    )
  }
  const startDrag = (d: Divider) => {
    cancel.current?.()
    const horizontal = d.node.direction === 'right'
    const onMove = (e: PointerEvent) => {
      const rect = root.current?.getBoundingClientRect()
      if (!rect) return
      const length = horizontal ? rect.width * d.box.w : rect.height * d.box.h
      if (length <= 0) return
      const pos = horizontal
        ? e.clientX - rect.left - rect.width * d.box.x
        : e.clientY - rect.top - rect.height * d.box.y
      const factor = Math.min(1, length / (d.minFirst + d.minSecond))
      resize(d, Math.min(Math.max(pos, d.minFirst * factor), length - d.minSecond * factor) / length)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      document.body.style.cursor = ''
      cancel.current = undefined
    }
    cancel.current = onUp
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    document.body.style.cursor = horizontal ? 'col-resize' : 'row-resize'
  }
  return (
    <div ref={root} style={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0 }}>
      {tab.panes.map((pane) => {
        const { x, y, w, h } = tab.zoomed ? { x: 0, y: 0, w: 1, h: 1 } : panes.get(pane.terminalId)!
        const active = pane === selected
        return (
          <div
            data-pane
            key={pane.terminalId}
            data-selected={active}
            onFocusCapture={() => {
              if (!active) {
                if (onSelect) onSelect(pane)
                else setLocal({ id: pane.terminalId, count: tab.panes.length })
              }
            }}
            style={{
              position: 'absolute',
              display: tab.zoomed && !active ? 'none' : 'flex',
              left: `calc(${pct(x)} + ${x ? 2 : 0}px)`,
              top: `calc(${pct(y)} + ${y ? 2 : 0}px)`,
              right: `calc(${pct(1 - x - w)} + ${x + w < 0.999999 ? 1 : 0}px)`,
              bottom: `calc(${pct(1 - y - h)} + ${y + h < 0.999999 ? 1 : 0}px)`,
            }}
          >
            {renderPane(pane, active)}
          </div>
        )
      })}
      {!tab.zoomed &&
        dividers.map((d) => {
          const { x, y, w, h } = d.box
          const side = d.node.direction === 'right'
          return (
            <div
              key={d.key}
              role="separator"
              aria-orientation={side ? 'vertical' : 'horizontal'}
              onDoubleClick={() => resize(d, 0.5)}
              onPointerDown={(e) => {
                e.preventDefault()
                startDrag(d)
              }}
              style={{
                position: 'absolute',
                zIndex: 4,
                background: 'var(--terminal-divider)',
                touchAction: 'none',
                cursor: side ? 'col-resize' : 'row-resize',
                left: side ? `calc(${pct(x + w * d.node.ratio)} - 1px)` : pct(x),
                top: side ? pct(y) : `calc(${pct(y + h * d.node.ratio)} - 1px)`,
                width: side ? 3 : pct(w),
                height: side ? pct(h) : 3,
              }}
            >
              <div className="split-grip" />
            </div>
          )
        })}
    </div>
  )
}
