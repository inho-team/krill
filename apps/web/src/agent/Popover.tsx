import { useEffect, type CSSProperties, type ReactNode } from 'react'

/** A small button inside the box. */
export const popButton: CSSProperties = {
  height: 30,
  padding: '0 12px',
  borderRadius: 8,
  border: '1px solid var(--line3)',
  background: 'var(--hover)',
  color: 'var(--text)',
  fontSize: 12.5,
  whiteSpace: 'nowrap',
}

/** The box above an input button. Closes on an outside press or Esc. The opening button does not let mousedown bubble out. */
export function Popover(p: {
  label: string
  role?: 'menu' | 'dialog'
  width: number | string
  align: 'left' | 'right'
  /** Places that must open downward, such as the buttons in the top bar. */
  down?: boolean
  onDismiss(): void
  children: ReactNode
}) {
  const { onDismiss } = p
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onDismiss()
    window.addEventListener('mousedown', onDismiss)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDismiss)
      window.removeEventListener('keydown', onKey)
    }
  }, [onDismiss])
  return (
    <div
      role={p.role ?? 'dialog'}
      aria-label={p.label}
      style={{
        position: 'absolute',
        ...(p.down ? { top: 'calc(100% + 10px)' } : { bottom: 42 }),
        [p.align]: 0,
        zIndex: 20,
        width: p.width,
        maxWidth: 'calc(100vw - 48px)',
        maxHeight: 360,
        overflowY: 'auto',
        boxSizing: 'border-box',
        padding: 6,
        wordBreak: 'keep-all',
        overflowWrap: 'anywhere',
        borderRadius: 10,
        background: 'var(--menu)',
        border: '1px solid var(--line3)',
        boxShadow: '0 12px 32px rgba(0,0,0,.35)',
      }}
    >
      {p.children}
    </div>
  )
}
