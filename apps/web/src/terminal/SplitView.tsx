import { useEffect, useRef, useState, type ReactNode } from 'react'
import { shownPane, type Pane, type TerminalTab } from '../api/store.js'
import {
  layoutOf,
  locate,
  replaceNode,
  type Divider,
  type Direction,
  type DropEdge,
  type Layout,
} from './pane-layout.js'
import { dragPane, type StripDrop } from './pane-drag.js'
import { SquareSplitHorizontal, SquareSplitVertical } from 'lucide-react'
import { useI18n } from '../i18n/index.js'
import { paneHint, paneShortcut } from './pane-shortcuts.js'
export { MIN_PANE } from './pane-layout.js'

type Props = {
  tab: TerminalTab
  onResize(sizes: number[], layout: Layout): void
  onSelect?(pane: Pane): void
  onSplit?(pane: Pane, direction: Direction): void
  onZoom?(): void
  onSwitch?(pane: Pane): boolean
  /** 칸 머리를 끌어 다른 칸 옆에 놓았다. */
  onMove?(from: Pane, to: Pane, edge: DropEdge): void
  /** 칸 머리를 끌어 탭 줄에 놓았다. */
  onDetach?(pane: Pane, at: StripDrop | undefined): void
  renderPane(pane: Pane, selected: boolean): ReactNode
}
const pct = (fraction: number) => fraction * 100 + '%'

function SplitButton({ split }: { split: (direction: Direction) => void }) {
  const { t } = useI18n()
  const ref = useRef<HTMLButtonElement>(null)
  const [right, setRight] = useState(true)
  useEffect(() => {
    const parent = ref.current?.parentElement
    if (!parent) return
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect
      if (box && box.width && box.height) setRight(box.width >= box.height)
    })
    observer.observe(parent)
    return () => observer.disconnect()
  }, [])
  const Icon = right ? SquareSplitHorizontal : SquareSplitVertical
  const label = t(right ? 'tabs.splitRight' : 'tabs.splitDown')
  return (
    <button
      ref={ref}
      className="terminal-split"
      type="button"
      title={label + ' (' + paneHint(right ? 'right' : 'down') + ')'}
      aria-label={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation()
        split(right ? 'right' : 'down')
      }}
    >
      <Icon size={12} aria-hidden />
    </button>
  )
}

export function SplitView({ tab, onResize, onSelect, onSplit, onZoom, onSwitch, onMove, onDetach, renderPane }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const cancel = useRef<() => void>(undefined)
  useEffect(() => () => cancel.current?.(), [tab.panes])
  const [local, setLocal] = useState<{ id: string; count: number }>()
  const selected =
    (!onSelect && local?.count === tab.panes.length ? tab.panes.find((p) => p.terminalId === local.id) : undefined) ??
    shownPane(tab)
  const layout = layoutOf(tab)
  const { panes, dividers } = locate(layout)
  const apply = (tree: Layout) => {
    const positions = locate(tree).panes
    onResize(
      tab.panes.map((p) => {
        const box = positions.get(p.terminalId)!
        return box.w * box.h
      }),
      tree,
    )
  }
  const resize = (d: Divider, ratio: number) => apply(replaceNode(layout, d.node, { ...d.node, ratio }))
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
  const drag = useRef<() => void>(undefined)
  useEffect(() => () => drag.current?.(), [tab.panes])
  return (
    <div ref={root} style={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0 }}>
      {tab.panes.map((pane) => {
        const { x, y, w, h } = tab.zoomed ? { x: 0, y: 0, w: 1, h: 1 } : panes.get(pane.terminalId)!
        const active = pane === selected
        return (
          <div
            data-pane
            key={pane.terminalId}
            data-pane-id={pane.terminalId}
            data-selected={active}
            onPointerDownCapture={(e) => {
              if (!onMove || !onDetach || tab.zoomed || tab.panes.length < 2 || !root.current) return
              drag.current?.()
              drag.current = dragPane(e.nativeEvent, {
                root: root.current,
                layout,
                source: pane.terminalId,
                onMove: (id, edge) =>
                  onMove(
                    pane,
                    tab.panes.find((p) => p.terminalId === id)!,
                    edge,
                  ),
                onDetach: (at) => onDetach(pane, at),
              })
            }}
            onKeyDownCapture={(e) => {
              if (
                e.defaultPrevented ||
                !(e.target instanceof Element) ||
                !e.target.closest('.xterm,.terminal-compose') ||
                e.target.closest('[role=dialog]')
              )
                return
              const action = paneShortcut(e.nativeEvent, navigator.platform.startsWith('Mac'))
              if (!action) return
              if (action === 'chat') {
                if (!onSwitch || (!e.repeat && !onSwitch(pane))) return
              } else if (action === 'right' || action === 'down') {
                if (!onSplit) return
                if (!e.repeat) onSplit(pane, action)
              } else {
                if (tab.panes.length < 2) return
                if (!e.repeat) {
                  if (action === 'zoom') onZoom?.()
                  else {
                    if (tab.zoomed) onZoom?.()
                    // 칸을 옮겨도 화면에 보이는 차례로 간다.
                    const order = [...panes.keys()]
                    const index = order.indexOf(pane.terminalId) + (action === 'next' ? 1 : -1)
                    onSelect?.(tab.panes.find((p) => p.terminalId === order.at(index % order.length))!)
                  }
                }
              }
              e.preventDefault()
              e.stopPropagation()
            }}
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
            {onSplit && <SplitButton split={(direction) => onSplit(pane, direction)} />}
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
