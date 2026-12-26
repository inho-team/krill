import { useEffect, useRef, type ReactNode } from 'react'
import { DialogFrame, ghostBtn, primaryBtn } from '../team/DialogFrame.js'
import { useI18n } from '../i18n/index.js'
import { useReturnFocus } from './use-focus.js'

/** A small sheet above the knowledge window. Focuses the first input (or Cancel without one). */
export function Sheet(p: { title: string; onClose(): void; footer: ReactNode; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  useReturnFocus(root)
  useEffect(() => {
    const find = (q: string) => root.current?.querySelector<HTMLElement>(q)
    ;(find('[data-first]') ?? find('input, textarea') ?? find('[data-cancel]'))?.focus()
  }, [])
  return (
    <div ref={root} style={{ display: 'contents' }}>
      <DialogFrame title={p.title} maxWidth={520} zIndex={42} onClose={p.onClose} footer={p.footer}>
        <div className="kn-sheet">{p.children}</div>
      </DialogFrame>
    </div>
  )
}

export function CancelButton({ onClick, label }: { onClick(): void; label?: string }) {
  const { t } = useI18n()
  return (
    <button type="button" data-cancel style={ghostBtn} onClick={onClick}>
      {label ?? t('knowledge.cancel')}
    </button>
  )
}

export function MainButton(p: { onClick(): void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" style={primaryBtn} disabled={p.disabled} onClick={p.onClick}>
      {p.children}
    </button>
  )
}

export const Problem = ({ children }: { children: string | undefined }) =>
  children ? (
    <p role="alert" className="kn-problem">
      {children}
    </p>
  ) : null
