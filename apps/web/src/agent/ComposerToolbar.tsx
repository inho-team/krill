import { Ellipsis } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'

type Controls = {
  mobile: boolean
  attach: ReactNode
  permission: ReactNode
  model: ReactNode
  context: ReactNode
  voice: ReactNode
  primary: ReactNode
  voiceOpen: boolean
  recording: boolean
  permissionOpen: boolean
}

type Control = 'context' | 'voice' | 'permission' | 'attach'

// Only the desktop folds the model name first. The right side is 6px, the left is 2px, and the two groups are 8px apart.
function fit(p: Controls, width: number, modelWidth: number, pinned: Control[]) {
  const hidden = new Set(pinned)
  const required = (model: number) => {
    // Adds the trailing gap for each left button, then subtracts the last one.
    const left =
      (hidden.has('attach') ? 0 : 34) +
      (p.permission && !hidden.has('permission') ? 30 : 0) +
      (hidden.size ? 26 : 0) -
      2
    // After the model come usage, the microphone, cancel recording, then stop or send, in that order.
    const right = (p.context && !hidden.has('context') ? 34 : 0) + (hidden.has('voice') ? 0 : p.recording ? 76 : 38)
    return left + 8 + model + right + 44
  }
  if (p.mobile || !width || (!hidden.size && required(modelWidth) <= width))
    return { hidden: new Set<Control>(), compact: false, wrap: false }
  for (const key of ['context', 'voice', 'permission', 'attach'] as const) {
    if (required(26) <= width) break
    if (!p[key] || (key === 'permission' && p.permissionOpen) || (key === 'voice' && (p.recording || p.voiceOpen)))
      continue
    hidden.add(key)
  }
  return { hidden, compact: true, wrap: required(26) > width }
}

export function ComposerToolbar(p: Controls) {
  const { t } = useI18n()
  const bar = useRef<HTMLDivElement>(null)
  const more = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  const [menu, setMenu] = useState<Control[]>([])
  const [measure, setMeasure] = useState({ width: 0, model: 0 })
  if (menu.length && (p.mobile || menu.some((key) => !p[key]))) setMenu([])
  const open = !p.mobile && menu.length > 0
  const { hidden, compact, wrap } = fit(p, measure.width, measure.model, menu)
  useLayoutEffect(() => {
    const row = bar.current!
    const label = row.querySelector<HTMLElement>('[data-model-label]')!
    const read = () => {
      const width = row.clientWidth
      const model = label.getBoundingClientRect().width + 12
      if (width) setMeasure((prev) => (prev.width === width && prev.model === model ? prev : { width, model }))
    }
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(row)
    observer.observe(label)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!open) {
      if (restoreFocus.current) {
        restoreFocus.current = false
        const target =
          more.current?.querySelector('button') ?? bar.current?.closest('[data-composer]')?.querySelector('textarea')
        target?.focus({ preventScroll: true })
      }
      return
    }
    const anchor = more.current
    if (!anchor) return
    anchor.querySelector<HTMLElement>('[role=dialog] button:enabled')?.focus({ preventScroll: true })
    const outside = (event: Event) => {
      if (!anchor.contains(event.target as Node)) setMenu([])
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      // If Esc arrives before the resize notification, focus goes to a button that disappears after closing.
      const width = bar.current!.clientWidth
      setMeasure((previous) => ({ ...previous, width }))
      restoreFocus.current = true
      setMenu([])
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])
  return (
    <div ref={bar} className="composer-toolbar" data-fold={compact || undefined} data-wrap={wrap || undefined}>
      {!hidden.has('attach') && p.attach}
      {!hidden.has('permission') && p.permission}
      {hidden.size > 0 && (
        <div ref={more} style={{ position: 'relative' }}>
          <button
            type="button"
            aria-label={t('agent.moreControls')}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setMenu(open ? [] : [...hidden])}
          >
            <Ellipsis size={16} />
          </button>
          {open && (
            <div
              role="dialog"
              aria-label={t('agent.moreControls')}
              className="composer-overflow"
              onClick={(event) => {
                if ((event.target as Element).closest('button')) setMenu([])
              }}
            >
              {(['attach', 'permission', 'context', 'voice'] as const).map(
                (key) => hidden.has(key) && <div key={key}>{p[key]}</div>,
              )}
            </div>
          )}
        </div>
      )}
      {!wrap && <span style={{ flex: 1 }} />}
      {p.model}
      {!hidden.has('context') && p.context}
      {!hidden.has('voice') && p.voice}
      {p.primary}
    </div>
  )
}
