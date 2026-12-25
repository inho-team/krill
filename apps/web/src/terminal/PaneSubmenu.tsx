import { useRef, useLayoutEffect, type ReactNode } from 'react'
export function PaneSubmenu({
  keyboard,
  back,
  keepOpen,
  label,
  children,
  ready = true,
  className = '',
}: {
  keyboard: boolean
  back(): void
  keepOpen(): void
  label: string
  children: ReactNode
  ready?: boolean
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = ref.current!
    const trigger = menu.previousElementSibling!
    const position = () => {
      const anchor = trigger.getBoundingClientRect()
      const width = menu.offsetWidth
      const left = anchor.right + 6 + width <= innerWidth - 6 ? anchor.right + 6 : anchor.left - width - 6
      menu.style.left = Math.max(6, Math.min(left, innerWidth - width - 6)) + 'px'
      menu.style.top = Math.max(6, Math.min(anchor.top - 7, innerHeight - menu.offsetHeight - 6)) + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(menu)
    window.addEventListener('resize', position)
    menu.parentElement?.addEventListener('scroll', position)
    if (keyboard) menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      menu.parentElement?.removeEventListener('scroll', position)
    }
  }, [keyboard, ready])
  return (
    <div
      className={'terminal-menu quote-menu ' + className}
      role="menu"
      aria-label={label}
      ref={ref}
      onPointerEnter={keepOpen}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          back()
        }
      }}
    >
      {children}
    </div>
  )
}
