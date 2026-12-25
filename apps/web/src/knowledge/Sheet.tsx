import { useEffect, useRef, type ReactNode } from 'react'
import { DialogFrame, ghostBtn, primaryBtn } from '../team/DialogFrame.js'
import { useI18n } from '../i18n/index.js'
import { useReturnFocus } from './use-focus.js'

/** 지식 창 위에 뜨는 작은 창. 첫 입력칸(없으면 취소)에 초점을 둔다. */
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
