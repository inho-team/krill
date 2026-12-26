import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { TabColors } from './TabColors.js'
import { TabSplit } from './TabSplit.js'
import type { DropEdge } from '../terminal/pane-layout.js'
import type { MenuItem } from './tab-menu.js'

/** Context menu. */
export function ContextMenu(p: {
  heading?: string
  x: number
  y: number
  items: MenuItem[]
  /** Opened with the keyboard. Focuses the first item and, when closed, returns to where focus was. */
  keyboard?: boolean | undefined
  /** The color row found only in tab menus. */
  color?: { value: string | undefined; pick(color: string | undefined): void } | undefined
  /** The row that moves the tab to a new split. Absent when it cannot be moved. */
  onSplit?: ((edge: DropEdge) => void) | undefined
  onPicked(): void
  onDismiss(): void
}) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = () => p.onDismiss()
    // Receives Esc first so it does not reach the terminal or editor behind the menu.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || box.current?.contains(document.activeElement)) return
      e.preventDefault()
      e.stopPropagation()
      close()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey, true)
    }
  })
  const back = useRef<Element | null>(null)
  useEffect(() => {
    if (!p.keyboard) return
    // When called again, does not treat the menu itself as the place to return to.
    if (!box.current?.contains(document.activeElement)) back.current = document.activeElement
    box.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus()
  }, [p.keyboard])
  const onMenuKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (back.current instanceof HTMLElement) back.current.focus()
      e.preventDefault()
      return p.onDismiss()
    }
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const items = [...(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])]
    items.at((items.indexOf(document.activeElement as HTMLElement) + step) % items.length)?.focus()
  }
  const [{ left, top }, setAt] = useState({ left: p.x, top: p.y })
  // Pulls the menu inward so it is not cut off by the window.
  useLayoutEffect(() => {
    const { offsetWidth: w = 0, offsetHeight: h = 0 } = box.current ?? {}
    setAt({
      left: Math.max(8, Math.min(p.x, window.innerWidth - w - 8)),
      top: Math.max(8, Math.min(p.y, window.innerHeight - h - 8)),
    })
  }, [p.x, p.y])
  return (
    <div
      ref={box}
      role="menu"
      onKeyDown={onMenuKey}
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left,
        top,
        zIndex: 30,
        minWidth: 180,
        // Keeps it from being measured at a reduced width when opened at the window's edge.
        width: 'max-content',
        padding: 6,
        borderRadius: 10,
        background: 'var(--menu)',
        border: '1px solid var(--line3)',
        boxShadow: '0 12px 32px rgba(0,0,0,.5)',
      }}
    >
      {p.heading && (
        <div
          dir="ltr"
          title={p.heading}
          style={{
            padding: 8,
            maxWidth: 240,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 12,
            color: 'var(--muted)',
          }}
        >
          {p.heading}
        </div>
      )}
      {p.items.map((item) => (
        <Fragment key={item.label}>
          {item.line && <div role="separator" style={{ height: 1, margin: '5px 4px', background: 'var(--line)' }} />}
          <button
            role="menuitem"
            className="row menu-item"
            disabled={item.disabled}
            onClick={() => {
              item.run()
              p.onPicked()
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              width: '100%',
              height: 30,
              padding: '0 10px',
              textAlign: 'left',
              fontSize: 13,
              color: item.danger ? 'var(--redtext)' : 'var(--text)',
              opacity: item.disabled ? 0.45 : 1,
            }}
          >
            <span>{item.label}</span>
            {item.shortcut && (
              <kbd
                aria-hidden
                style={{ marginLeft: 'auto', paddingLeft: 24, font: 'inherit', fontSize: 12, color: 'var(--muted)' }}
              >
                {item.shortcut}
              </kbd>
            )}
          </button>
        </Fragment>
      ))}
      {p.onSplit && (
        <TabSplit
          onPick={(edge) => {
            p.onSplit?.(edge)
            p.onPicked()
          }}
        />
      )}
      {p.color && (
        <TabColors
          value={p.color.value}
          onPick={(color) => {
            p.color?.pick(color)
            p.onPicked()
          }}
        />
      )}
    </div>
  )
}
