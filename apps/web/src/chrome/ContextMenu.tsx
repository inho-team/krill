import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { TabColors } from './TabColors.js'
import { TabSplit } from './TabSplit.js'
import type { DropEdge } from '../terminal/pane-layout.js'
import type { MenuItem } from './tab-menu.js'

/** 문맥 메뉴. */
export function ContextMenu(p: {
  heading?: string
  x: number
  y: number
  items: MenuItem[]
  /** 키보드로 열었다. 첫 항목에 초점을 두고, 닫으면 있던 곳으로 돌아간다. */
  keyboard?: boolean | undefined
  /** 탭 메뉴에만 있는 색 줄. */
  color?: { value: string | undefined; pick(color: string | undefined): void } | undefined
  /** 탭을 새 분할로 옮기는 줄. 옮길 수 없으면 두지 않는다. */
  onSplit?: ((edge: DropEdge) => void) | undefined
  onPicked(): void
  onDismiss(): void
}) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = () => p.onDismiss()
    // 메뉴 뒤에 있는 터미널이나 편집기까지 Esc가 가지 않게 먼저 받는다.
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
    // 다시 불려도 메뉴 자신을 돌아갈 곳으로 삼지 않는다.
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
  // 메뉴가 창 밖으로 잘리지 않게 안으로 당긴다.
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
        // 창 끝에서 열면 줄어든 폭으로 재지 않게 한다.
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
