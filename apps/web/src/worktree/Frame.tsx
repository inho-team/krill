import type { CSSProperties, ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { Sheet } from '../mobile/NewTabSheet.js'
import { DialogFrame, ghostBtn, input, primaryBtn } from '../team/DialogFrame.js'

/** 워크트리 대화상자의 틀. 폰에서는 아래 시트, 넓은 화면에서는 가운데 창이다. */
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

/** iOS가 초점에 화면을 확대하지 않는 글자 크기. */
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

/** 취소. 하던 일은 이어지므로 창만 닫는다. */
export function CloseButton(p: { phone: boolean; autoFocus?: boolean; onClose(): void }) {
  const { t } = useI18n()
  return (
    <Button phone={p.phone} autoFocus={p.autoFocus ?? false} onClick={p.onClose}>
      {t('add.cancel')}
    </Button>
  )
}
