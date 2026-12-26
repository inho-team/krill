import type { ExtensionPanel } from '@pitter/protocol'
import { useRef, useState, type ReactNode } from 'react'
import type { ExtensionBridge } from '../../api/client.js'
import { useI18n } from '../../i18n/index.js'
import { CloseIcon } from '../../theme/icons.js'
import { BarButton } from '../AddressBar.js'
import { usePlacedPage } from '../usePlacedPage.js'
import { ExtensionIcon } from './ExtensionButtons.js'
import './extensions.css'

const KEY = 'pitter.browserExtensionPanel'
/** The initial width and limits match orca. */
const FIRST = 400
const MIN = 360
const SHARE = 2 / 3
const load = () => {
  const n = Number(localStorage.getItem(KEY))
  return Number.isFinite(n) && n >= MIN ? n : FIRST
}

/** The page, and the pane to its right when an extension opened one (chrome.sidePanel). The desktop app draws that pane over this spot too. */
export function ExtensionPanelSplit(p: {
  api: ExtensionBridge | undefined
  panel: ExtensionPanel | undefined
  show: boolean
  children: ReactNode
}) {
  const { t } = useI18n()
  const { panel } = p
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(load)
  const dragging = useRef(false)
  const { area, still } = usePlacedPage(panel && `panel:${panel.id}`, p.show)
  const resize = (n: number) => {
    const max = Math.max(MIN, Math.round((box.current?.getBoundingClientRect().width ?? 0) * SHARE))
    const next = Math.min(max, Math.max(MIN, Math.round(n)))
    setWidth(next)
    localStorage.setItem(KEY, String(next))
  }
  const end = () => {
    dragging.current = false
    document.body.style.cursor = ''
  }
  return (
    <div ref={box} className="extension-split">
      <div>{p.children}</div>
      {panel && (
        <>
          <div
            role="separator"
            aria-label={t('extensions.panelSize')}
            aria-orientation="vertical"
            aria-valuenow={width}
            aria-valuemin={MIN}
            tabIndex={0}
            className="browser-split-grip"
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.currentTarget.setPointerCapture?.(e.pointerId)
              dragging.current = true
              document.body.style.cursor = 'col-resize'
            }}
            onPointerMove={(e) => {
              const b = dragging.current ? box.current?.getBoundingClientRect() : undefined
              if (b) resize(b.right - e.clientX)
            }}
            onPointerUp={end}
            onPointerCancel={end}
            onLostPointerCapture={end}
            onDoubleClick={() => resize(FIRST)}
            onKeyDown={(e) => {
              const step = e.key === 'ArrowLeft' ? 16 : e.key === 'ArrowRight' ? -16 : 0
              if (!step) return
              e.preventDefault()
              resize(width + step)
            }}
          />
          <section
            className="browser-devtools extension-panel"
            aria-label={panel.name}
            style={{ flex: `0 0 min(${width}px, ${SHARE * 100}%)` }}
          >
            <header>
              <ExtensionIcon src={panel.iconDataUrl} size={14} />
              <span className="browser-clip">{panel.name}</span>
              <BarButton
                label={t('extensions.panelClose')}
                disabled={false}
                onClick={() => void p.api?.act({ do: 'panelClose', panel: panel.id }).catch(() => {})}
              >
                <CloseIcon size={13} />
              </BarButton>
            </header>
            <div ref={area} data-rect="extension-panel">
              {still && <img alt="" src={still} />}
            </div>
          </section>
        </>
      )}
    </div>
  )
}
