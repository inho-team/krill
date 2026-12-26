import type { CSSProperties, ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { Sheet } from '../mobile/NewTabSheet.js'
import { DialogFrame, ghostBtn, input, primaryBtn } from '../team/DialogFrame.js'

/** The frame of worktree dialogs. A bottom sheet on phones, a centered dialog on wide screens. */
export function Frame(p: { title: string; phone: boolean; onClose(): void; children: ReactNode; footer: ReactNode }) {
  if (!p.phone)
    return (
      <DialogFrame title={p.title} maxWidth={460} zIndex={40} onClose={p.onClose} footer={p.footer}>
        <div style={{ ...body, padding: 20 }}>{p.children}</div>
      </DialogFrame>
    )
  return (
    <Sheet title={p.title} onClose={p.onClose} zIndex={40}>
      <div style={{ ...body, padding: '4px 8px 0' }}>
        {p.children}
        <div style={{ display: 'flex', gap: 8 }}>{p.footer}</div>
      </div>
    </Sheet>
  )
}

const body = { display: 'flex', flexDirection: 'column', gap: 14 } as const

/** A font size at which iOS does not zoom the page on focus. */
export const fieldOf = (phone: boolean): CSSProperties =>
  phone ? { ...input, height: 44, borderRadius: 10, fontSize: 16, boxSizing: 'border-box' } : input

export function Button(p: {
  phone: boolean
  kind?: 'primary' | 'danger'
  disabled?: boolean
  autoFocus?: boolean
  onClick(): void
  children: ReactNode
}) {
  return (
    <button
      disabled={p.disabled}
      autoFocus={p.autoFocus}
      onClick={p.onClick}
      style={{
        ...(p.kind ? primaryBtn : ghostBtn),
        ...(p.kind === 'danger' ? { background: '#C9382E', color: '#fff' } : {}),
        ...(p.phone ? { flex: 1, height: 48, borderRadius: 12, fontSize: 15 } : {}),
        opacity: p.disabled ? 0.45 : 1,
      }}
    >
      {p.children}
    </button>
  )
}

/** Cancel. The work in progress continues, so only the dialog closes. */
export function CloseButton(p: { phone: boolean; autoFocus?: boolean; onClose(): void }) {
  const { t } = useI18n()
  return (
    <Button phone={p.phone} autoFocus={p.autoFocus ?? false} onClick={p.onClose}>
      {t('add.cancel')}
    </Button>
  )
}
