import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import '../theme/form.css'

/** 공통 대화상자 틀(시안 4.0.7절: 가림막 .5 패딩 24, r14, 바탕 menu, 머리 16px 20px, 바닥 14px 20px). */
export function DialogFrame(p: {
  title: string
  maxWidth: number
  zIndex: number
  onClose(): void
  /** Without it there is no footer row. */
  footer?: ReactNode
  children: ReactNode
  /** Header content instead of the title text. `title` stays the accessible name. */
  head?: ReactNode
  /** Tab row pinned between the header and the body. */
  tabs?: ReactNode
  /** Error pinned right above the footer. */
  alert?: string
  /** Fixed height so the dialog does not jump when tabs change. */
  height?: number
}) {
  const { t } = useI18n()
  const { onClose } = p
  useEscape(onClose)
  return (
    <div
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: p.zIndex,
        background: 'rgba(0,0,0,.5)',
        padding: 24,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={p.title}
        style={{
          width: '100%',
          maxWidth: p.maxWidth,
          maxHeight: '100%',
          ...(p.height ? { height: p.height } : {}),
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          borderRadius: 14,
          background: 'var(--menu)',
          border: '1px solid var(--line3)',
          boxShadow: '0 24px 60px rgba(0,0,0,.45)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: p.tabs ? 'flex-start' : 'center',
            padding: p.tabs ? '20px 20px 12px 24px' : '16px 20px 16px 24px',
            ...(p.tabs ? {} : { borderBottom: '1px solid var(--line)' }),
          }}
        >
          {p.head ?? <span style={{ fontSize: 17, fontWeight: 700 }}>{p.title}</span>}
          <button
            aria-label={t('add.close')}
            onClick={onClose}
            style={{
              flex: 'none',
              marginLeft: 'auto',
              width: 32,
              height: 32,
              borderRadius: 8,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--muted)',
            }}
          >
            <CloseIcon size={14} stroke={2.4} />
          </button>
        </div>
        {p.tabs}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>{p.children}</div>
        {p.alert && (
          <div role="alert" className="ui-alert">
            {p.alert}
          </div>
        )}
        {p.footer && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 8,
              padding: '14px 24px',
              borderTop: '1px solid var(--line)',
            }}
          >
            {p.footer}
          </div>
        )}
      </div>
    </div>
  )
}

export const fieldLabel = { fontSize: 12, fontWeight: 600, color: 'var(--text3)' } as const
export const input = {
  height: 38,
  padding: '0 12px',
  borderRadius: 8,
  border: '1px solid var(--line2)',
  background: 'var(--bg)',
  color: 'var(--text)',
  fontSize: 14,
  width: '100%',
} as const
export const ghostBtn = {
  height: 36,
  padding: '0 16px',
  borderRadius: 8,
  border: '1px solid var(--line2)',
  fontSize: 13,
} as const
export const primaryBtn = {
  height: 36,
  padding: '0 18px',
  borderRadius: 8,
  background: 'var(--accent-fill)',
  color: 'var(--accent-on)',
  fontSize: 13,
  fontWeight: 600,
} as const
