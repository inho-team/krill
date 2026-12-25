import { usePitterSettings } from '../settings/SettingsProvider.js'
import { usePaneDrag } from './use-pane-drag.js'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { shownPane, type Pane, type TerminalTab, type PitterStore } from '../api/store.js'
import { layoutOf, locate, replaceNode, type Divider, type Direction, type Layout } from './pane-layout.js'
import { SquareSplitHorizontal, SquareSplitVertical } from 'lucide-react'
import { useI18n } from '../i18n/index.js'
import { paneHint, paneShortcut } from './pane-shortcuts.js'
export { MIN_PANE } from './pane-layout.js'

function acceptsShortcut(e: React.KeyboardEvent) {
  return (
    !e.defaultPrevented &&
    e.target instanceof Element &&
    !!e.target.closest('.xterm,.terminal-compose') &&
    !e.target.closest('[role=dialog]')
  )
}

type Props = {
  tab: TerminalTab
  onTabDrop?: PitterStore['dropPane']
  onResize(sizes: number[], layout: Layout): void
  onSelect?(pane: Pane): void
  onSplit?(pane: Pane, direction: Direction): void
  onZoom?(): void
  onSwitch?(pane: Pane): boolean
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

export function SplitView({ tab, onResize, onTabDrop, onSelect, onSplit, onZoom, onSwitch, renderPane }: Props) {
  const { settings, light } = usePitterSettings()
  const thickness = settings.terminalDividerThicknessPx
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
  const { preview, begin } = usePaneDrag(tab, layout, apply, onTabDrop)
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
  return (
    <div ref={root} style={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0 }}>
      {tab.panes.map((pane) => {
        const { x, y, w, h } = tab.zoomed ? { x: 0, y: 0, w: 1, h: 1 } : panes.get(pane.terminalId)!
        const active = pane === selected
        return (
          <div
            data-pane
            data-drag-source={preview?.source === pane.terminalId || undefined}
            onPointerDownCapture={(e) => begin(e, pane.terminalId)}
            key={pane.terminalId}
            data-selected={active}
            onKeyDownCapture={(e) => {
              if (!acceptsShortcut(e)) return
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
            {preview?.target?.id === pane.terminalId && (
              <div aria-hidden className="pane-drop" data-edge={preview.target.edge} />
            )}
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
                background:
                  (light ? settings.terminalDividerColorLight : settings.terminalDividerColorDark) ??
                  'var(--terminal-divider)',
                touchAction: 'none',
                cursor: side ? 'col-resize' : 'row-resize',
                left: side ? `calc(${pct(x + w * d.node.ratio)} - ${thickness / 2}px)` : pct(x),
                top: side ? pct(y) : `calc(${pct(y + h * d.node.ratio)} - ${thickness / 2}px)`,
                width: side ? thickness : pct(w),
                height: side ? pct(h) : thickness,
              }}
            >
              <div className="split-grip" />
            </div>
          )
        })}
    </div>
  )
}
