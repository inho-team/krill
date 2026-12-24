import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { BranchIcon, DotsIcon, FileIcon, SidePanelIcon, TicketsIcon } from '../theme/icons.js'
import { visibleTools, type Tool } from './panel-routing.js'

const allTools: Tool[] = ['files', 'git', 'checks', 'tickets']
function ChecksIcon({ size }: { size: number }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 20 20"
      stroke="currentColor"
      fill="none"
      strokeWidth="1.6"
      strokeLinecap="round"
    >
      <path d="m2 5 2 2 3-4M10 5h8M2 14l2 2 3-4m3 2h8" />
    </svg>
  )
}
const icons = { checks: ChecksIcon, files: FileIcon, git: BranchIcon, tickets: TicketsIcon }
export function RightToolBar(p: {
  supportsGit: boolean
  active: Tool
  onPick(tool: Tool): void
  onClose(): void
  title: string
  tickets: number
  gitBadge: string | undefined
  children: ReactNode
}) {
  const tools: Tool[] = p.supportsGit ? allTools : ['files', 'tickets']
  const { t } = useI18n()
  const bar = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(360)
  const [more, setMore] = useState(false)
  useEffect(() => {
    if (!bar.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(bar.current)
    return () => observer.disconnect()
  }, [])
  const reserve = Math.min(68, (p.gitBadge?.length ?? 0) * 6) + (p.tickets ? 16 : 0)
  const shown = visibleTools(width - reserve, tools, p.active)
  const hidden = tools.filter((id) => !shown.includes(id))
  const choose = (tool: Tool) => {
    p.onPick(tool)
    setMore(false)
    requestAnimationFrame(() => bar.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus())
  }
  const label = (id: Tool) => t(`right.${id}`)
  const close = t('panel.closeRight')
  return (
    <>
      <div
        ref={bar}
        className="tool-strip"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setMore(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && more) {
            e.stopPropagation()
            setMore(false)
            bar.current?.querySelector<HTMLButtonElement>('[aria-haspopup]')?.focus()
          }
        }}
      >
        <div
          role="tablist"
          aria-label={t('panel.right')}
          onKeyDown={(e) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
            e.preventDefault()
            const index = tools.indexOf(p.active) + (e.key === 'ArrowLeft' ? -1 : 1)
            choose(
              e.key === 'Home' ? 'files' : e.key === 'End' ? 'tickets' : tools[(index + tools.length) % tools.length]!,
            )
          }}
        >
          {shown.map((id) => {
            const Icon = icons[id]
            const badge = id === 'git' ? p.gitBadge : id === 'tickets' ? p.tickets : undefined
            return (
              <button
                type="button"
                key={id}
                role="tab"
                aria-selected={p.active === id}
                tabIndex={p.active === id ? 0 : -1}
                title={
                  label(id) +
                  (id === 'git' || id === 'files'
                    ? '  ' + (navigator.platform.startsWith('Mac') ? '⌘⇧' : 'Ctrl+Shift+') + (id === 'git' ? 'G' : 'E')
                    : '')
                }
                aria-label={label(id) + (badge ? ' ' + badge : '')}
                onClick={() => p.onPick(id)}
              >
                <Icon size={16} />
                {!!badge && <span className="tool-count">{badge}</span>}
              </button>
            )
          })}
        </div>
        {hidden.length > 0 && (
          <>
            <button
              title={t('panel.more')}
              aria-label={t('panel.more')}
              aria-haspopup="menu"
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              <DotsIcon size={16} />
            </button>
            {more && (
              <div role="menu">
                {hidden.map((id) => (
                  <button role="menuitem" key={id} onClick={() => choose(id)}>
                    {label(id)}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        <button className="fold-panel" title={close} aria-label={close} onClick={p.onClose}>
          <SidePanelIcon side="right" size={17} />
        </button>
      </div>
      <div className="tool-actions">
        <strong title={p.title}>{p.title}</strong>
        {p.children}
      </div>
    </>
  )
}
