import type { BrowserAct } from '@pitter/protocol'
import { useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { BottomPanelIcon, CloseIcon, PopOutIcon, SidePanelIcon } from '../theme/icons.js'
import { BarButton } from './AddressBar.js'
import { usePlacedPage } from './usePlacedPage.js'

type Layout = { side: 'bottom' | 'right'; bottom: number; right: number }
const KEY = 'pitter.browserDevtools'
/** The initial size and limits match orca (share of the pane). */
const FIRST: Layout = { side: 'bottom', bottom: 0.4, right: 0.45 }
const MIN = 0.15
const clamp = (n: unknown, or: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(1 - MIN, Math.max(MIN, n)) : or

function load(): Layout {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Layout> | null
    return {
      side: v?.side === 'right' ? 'right' : 'bottom',
      bottom: clamp(v?.bottom, FIRST.bottom),
      right: clamp(v?.right, FIRST.right),
    }
  } catch {
    return FIRST
  }
}

/** The page, with the developer tools docked beside or below it when open. The desktop app draws the tools over this spot too. */
export function DevToolsSplit(p: {
  pageId: string
  open: boolean
  show: boolean
  act(a: BrowserAct): void
  children: ReactNode
}) {
  const { t } = useI18n()
  const [layout, setLayout] = useState(load)
  const box = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const { area, still } = usePlacedPage(`devtools:${p.pageId}`, p.open && p.show)
  const { side } = layout
  const part = layout[side]
  const change = (next: Layout) => {
    setLayout(next)
    localStorage.setItem(KEY, JSON.stringify(next))
  }
  const resize = (n: number) => change({ ...layout, [side]: clamp(n, FIRST[side]) })
  const end = () => {
    dragging.current = false
    document.body.style.cursor = ''
  }
  const other = side === 'bottom' ? 'right' : 'bottom'
  return (
    <div ref={box} className="browser-split" data-side={side}>
      <div style={{ flex: `${p.open ? 1 - part : 1} 1 0` }}>{p.children}</div>
      {p.open && (
        <>
          <div
            role="separator"
            aria-label={t('browser.devtoolsSize')}
            aria-orientation={side === 'bottom' ? 'horizontal' : 'vertical'}
            aria-valuenow={Math.round(part * 100)}
            aria-valuemin={MIN * 100}
            aria-valuemax={(1 - MIN) * 100}
            tabIndex={0}
            className="browser-split-grip"
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.currentTarget.setPointerCapture?.(e.pointerId)
              dragging.current = true
              document.body.style.cursor = side === 'bottom' ? 'row-resize' : 'col-resize'
            }}
            onPointerMove={(e) => {
              const b = dragging.current ? box.current?.getBoundingClientRect() : undefined
              if (!b?.width || !b.height) return
              resize(side === 'bottom' ? (b.bottom - e.clientY) / b.height : (b.right - e.clientX) / b.width)
            }}
            onPointerUp={end}
            onPointerCancel={end}
            onLostPointerCapture={end}
            onDoubleClick={() => resize(FIRST[side])}
            onKeyDown={(e) => {
              const grow = side === 'bottom' ? 'ArrowUp' : 'ArrowLeft'
              const less = side === 'bottom' ? 'ArrowDown' : 'ArrowRight'
              if (e.key !== grow && e.key !== less) return
              e.preventDefault()
              resize(part + (e.key === grow ? 0.02 : -0.02))
            }}
          />
          <section className="browser-devtools" aria-label={t('browser.devtools')} style={{ flex: `${part} 1 0` }}>
            <header>
              <span>{t('browser.devtools')}</span>
              <BarButton
                label={t(other === 'right' ? 'browser.devtoolsRight' : 'browser.devtoolsBottom')}
                disabled={false}
                onClick={() => change({ ...layout, side: other })}
              >
                {other === 'right' ? <SidePanelIcon side="right" size={14} /> : <BottomPanelIcon size={14} />}
              </BarButton>
              <BarButton
                label={t('browser.devtoolsWindow')}
                disabled={false}
                onClick={() => p.act({ do: 'devtools', to: 'window' })}
              >
                <PopOutIcon size={14} />
              </BarButton>
              <BarButton
                label={t('browser.devtoolsClose')}
                disabled={false}
                onClick={() => p.act({ do: 'devtools', to: 'close' })}
              >
                <CloseIcon size={13} />
              </BarButton>
            </header>
            <div ref={area} data-rect="devtools">
              {still && <img alt="" src={still} />}
            </div>
          </section>
        </>
      )}
    </div>
  )
}
