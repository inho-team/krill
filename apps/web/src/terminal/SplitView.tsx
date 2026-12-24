import { usePitterSettings } from '../settings/SettingsProvider.js'
import { Fragment, useRef, useState, useLayoutEffect, type ReactNode } from 'react'
import type { Pane, TerminalTab } from '../api/store.js'

/** 최소 칸 폭(px). */
export const MIN_PANE = 240

export type PaneControl = { preferred: boolean; move: (step: number) => void; toggle: () => void }
type Props = {
  tab: TerminalTab
  onResize(sizes: number[]): void
  renderPane(pane: Pane, index: number, control: PaneControl): ReactNode
}

/** 탭 안 칸을 가로로 나눈다. 칸 사이는 세로 경계선만 있고 칸 머리는 없다(4.1절, 7.2절 Q5). */
export function SplitView({ tab, onResize, renderPane }: Props) {
  const { settings, light } = usePitterSettings()
  const root = useRef<HTMLDivElement>(null)

  const layout = JSON.stringify(tab.panes.map((p) => [p.hostId, p.terminalId]))
  const [view, setView] = useState<{ layout: string; focus: number; expanded: number }>()
  const expanded = view?.layout === layout ? view.expanded : -1
  useLayoutEffect(() => {
    if (view?.layout === layout)
      root.current?.querySelectorAll<HTMLElement>('[data-pane] .xterm-helper-textarea')[view.focus]?.focus()
  }, [view, layout])
  function show(index: number, zoom: boolean) {
    if (tab.panes.length > 1) setView({ layout, focus: index, expanded: zoom ? index : -1 })
  }

  const startDrag = (i: number) => {
    const sizes = tab.sizes
    const onMove = (e: PointerEvent) => {
      const box = root.current?.getBoundingClientRect()
      if (!box || box.width <= 0) return
      const W = box.width
      const before = sizes.slice(0, i).reduce((a, b) => a + b, 0) * W
      const pair = ((sizes[i] ?? 0) + (sizes[i + 1] ?? 0)) * W
      const lo = Math.min(MIN_PANE, pair / 2)
      const left = Math.min(Math.max(e.clientX - box.left - before, lo), pair - lo)
      const next = [...sizes]
      next[i] = left / W
      next[i + 1] = (pair - left) / W
      onResize(next)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      document.body.style.cursor = ''
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    document.body.style.cursor = 'col-resize'
  }

  return (
    <div ref={root} style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex' }}>
      {tab.panes.map((pane, i) => (
        <Fragment key={`${pane.hostId}/${pane.terminalId}`}>
          {i > 0 && expanded < 0 && (
            <div
              role="separator"
              aria-orientation="vertical"
              onPointerDown={(e) => {
                e.preventDefault()
                startDrag(i - 1)
              }}
              style={{
                position: 'relative',
                flex: 'none',
                width: settings.terminalDividerThicknessPx,
                background:
                  (light ? settings.terminalDividerColorLight : settings.terminalDividerColorDark) ?? 'var(--line)',
                cursor: 'col-resize',
                touchAction: 'none',
              }}
            >
              {/* 구분선을 잡기 쉽게 양옆으로 넓힌 손잡이(터치 화면에서는 더 넓다, tokens.css) */}
              <div className="split-grip" />
            </div>
          )}
          <div
            data-pane
            style={{
              flex: expanded === i ? 1 : `${tab.sizes[i] ?? 1} 1 0`,
              minWidth: 0,
              minHeight: 0,
              display: expanded < 0 || expanded === i ? 'flex' : 'none',
            }}
          >
            {renderPane(pane, i, {
              preferred: (view?.layout === layout ? view.focus : tab.panes.length - 1) === i,
              toggle: () => show(i, expanded !== i),
              move: (step) => {
                if (tab.panes.length < 2) return
                const index = (i + step + tab.panes.length) % tab.panes.length
                show(index, expanded >= 0)
              },
            })}
          </div>
        </Fragment>
      ))}
    </div>
  )
}
