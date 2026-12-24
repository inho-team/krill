import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'

type Props = {
  side: 'left' | 'right'
  mode: 'docked' | 'drawer'
  open: boolean
  /** 고정일 때의 폭. */
  width: number
  label: string
  onClose(): void
  children: ReactNode
}

const DRAWER = { left: 'min(300px, 88vw)', right: 'min(380px, 88vw)' }

/**
 * 양옆 패널. 넓으면 제자리에 고정하고, 좁으면 가운데 위로 여는 서랍이 된다.
 * 서랍은 role=dialog라 네이티브 브라우저 페이지가 그동안 떨어진다(useCovered).
 */
export function SidePanel({ side, mode, open, width, label, onClose, children }: Props) {
  const drawer = mode === 'drawer'
  const dialog = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    if (!drawer || !open) return
    dialog.current?.focus()
    // 서랍 위에 대화 상자가 떠 있으면 Escape는 그 대화 상자의 몫이다.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && document.querySelectorAll('[role="dialog"]').length === 1) close.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
    }
  }, [drawer, open])
  if (drawer && !open) return null
  const base: CSSProperties = {
    boxSizing: 'content-box',
    minHeight: 0,
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    [side === 'left' ? 'borderRight' : 'borderLeft']: '1px solid var(--line)',
    background: 'var(--panel)',
  }
  if (!drawer)
    return (
      <aside data-region={side} style={{ ...base, flex: `0 0 ${width}px` }}>
        {children}
      </aside>
    )
  return (
    <>
      <div
        data-drawer-backdrop
        onClick={onClose}
        style={{ position: 'absolute', inset: 0, zIndex: 25, background: 'rgba(0,0,0,.45)' }}
      />
      <aside
        data-region={side}
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        style={{
          ...base,
          position: 'absolute',
          top: 0,
          bottom: 0,
          [side]: 0,
          zIndex: 26,
          width: DRAWER[side],
          boxShadow: '0 12px 32px rgba(0,0,0,.5)',
        }}
      >
        {children}
      </aside>
    </>
  )
}
