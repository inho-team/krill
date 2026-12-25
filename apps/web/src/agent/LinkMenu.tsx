import { Check, Copy, ExternalLink, FileText, Globe } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useLinkTabs } from '../browser/link-context.js'
import { useI18n } from '../i18n/index.js'
import type { FileTarget } from '../terminal/terminal-files.js'
import './link-menu.css'

export type LinkAction = {
  target: FileTarget | string
  anchor: HTMLElement
  point?: { left: number; top: number; bottom: number }
}
export function linkAction(target: FileTarget | string, anchor: HTMLElement, event?: MouseEvent): LinkAction {
  if (!event || event.detail === 0) return { target, anchor }
  return { target, anchor, point: { left: event.clientX, top: event.clientY, bottom: event.clientY } }
}

export function destination({ path, line, column }: FileTarget) {
  return path + (line ? ':' + line : '') + (column ? ':' + column : '')
}

export function LinkMenu({
  action,
  open,
  close,
  failed,
}: {
  action: LinkAction
  open: () => void
  close: () => void
  failed: () => void
}) {
  const { t } = useI18n()
  const tabs = useLinkTabs()
  const ref = useRef<HTMLDivElement>(null)
  const [copied, setCopied] = useState(false)
  const web = typeof action.target === 'string'
  const label = typeof action.target === 'string' ? action.target : destination(action.target)
  const value = typeof action.target === 'string' ? action.target : action.target.path
  useLayoutEffect(() => {
    const el = ref.current!
    const { anchor } = action
    el.showPopover()
    const rect = action.point ?? anchor.getBoundingClientRect()
    el.style.left = Math.max(8, Math.min(rect.left, innerWidth - el.offsetWidth - 8)) + 'px'
    el.style.top =
      Math.max(
        8,
        rect.top >= el.offsetHeight + 14
          ? rect.top - el.offsetHeight - 6
          : Math.min(innerHeight - el.offsetHeight - 8, rect.bottom + 6),
      ) + 'px'
    const hide = () => el.hidePopover()
    const scroll = (e: Event) => {
      if (!el.contains(e.target as Node)) hide()
    }
    window.addEventListener('resize', hide)
    document.addEventListener('scroll', scroll, true)
    el.querySelector<HTMLButtonElement>('.link-action-open')?.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', hide)
      hide()
    }
  }, [action])
  return (
    <div
      ref={ref}
      className="link-action-menu"
      role="dialog"
      aria-label={label}
      popover="auto"
      onToggle={(e) => {
        if (!e.currentTarget.matches(':popover-open')) close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
          action.anchor.focus({ preventScroll: true })
        }
      }}
    >
      <div>
        <span className="mono" title={label}>
          {label}
        </span>
        <button
          type="button"
          aria-label={t(copied ? 'agent.code.copied' : web ? 'agent.copyUrl' : 'agent.copyPath')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value)
              setCopied(true)
            } catch {
              failed()
            }
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
      <button type="button" className="link-action-open" onClick={open}>
        {web ? <ExternalLink size={15} /> : <FileText size={15} />}
        {t(web ? 'agent.openUrl' : 'agent.openFile')}
      </button>
      {web &&
        tabs.map((tab) => (
          <button
            key={tab.label}
            type="button"
            className="link-action-row"
            onClick={() => {
              close()
              tab.run(value)
            }}
          >
            <Globe size={15} />
            {tab.label}
          </button>
        ))}
    </div>
  )
}
