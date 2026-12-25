import { useEffect, type CSSProperties, type ReactNode } from 'react'

/** 상자 안의 작은 단추. */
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

/** 입력창 단추 위에 뜨는 상자. 바깥을 누르거나 Esc를 누르면 닫힌다. 여는 단추는 mousedown을 밖으로 내보내지 않는다. */
export function Popover(p: {
  label: string
  role?: 'menu' | 'dialog'
  width: number | string
  align: 'left' | 'right'
  /** 위쪽 막대의 단추처럼 아래로 열어야 하는 자리. */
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
