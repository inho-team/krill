import { useEffect, useRef, useState, type ReactNode } from 'react'
import './machine-tools.css'

/** A status bar button and the panel that opens above it. An outside press or Esc closes it and returns focus to the button. */
export function StatusMenu(p: {
  icon: ReactNode
  /** The button's name and tooltip. */
  label: string
  title: string
  count?: number | undefined
  /** Shown in the accent color. */
  on?: boolean
  onOpen?(open: boolean): void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const { onOpen } = p
  const show = (next: boolean) => {
    setOpen(next)
    onOpen?.(next)
  }
  const latest = useRef(show)
  useEffect(() => {
    latest.current = show
  })
  useEffect(() => {
    if (!open) return
    const outside = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) latest.current(false)
    }
    window.addEventListener('mousedown', outside)
    return () => window.removeEventListener('mousedown', outside)
  }, [open])
  return (
    <div
      ref={root}
      className="status-tool"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        show(false)
        root.current?.querySelector('button')?.focus()
      }}
    >
      <button
        aria-label={p.label}
        title={p.label}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-on={p.on === true}
        onClick={() => show(!open)}
      >
        {p.icon}
        {p.count !== undefined && <span>{p.count}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label={p.title} className="status-pop">
          <h3>{p.title}</h3>
          {p.children}
        </div>
      )}
    </div>
  )
}
