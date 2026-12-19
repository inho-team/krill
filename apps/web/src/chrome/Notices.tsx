import type { Notice } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'

/** 오류 알림. orca 응답이 원인이면 메서드 이름을 보여 준다(설계 6.3). bottom은 폰에서 하단 탭을 피하는 높이. */
export function Notices({
  notices,
  onDismiss,
  bottom = 42,
}: {
  notices: Notice[]
  onDismiss(id: string): void
  bottom?: number
}) {
  const { t } = useI18n()
  if (notices.length === 0) return null
  return (
    <div
      data-rect="notices"
      style={{
        position: 'fixed',
        right: 16,
        bottom,
        zIndex: 50,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        width: 360,
      }}
    >
      {notices.slice(-3).map((n) => (
        <div
          key={n.id}
          role="alert"
          style={{
            display: 'flex',
            gap: 8,
            padding: '10px 12px',
            borderRadius: 10,
            background: 'var(--menu)',
            border: '1px solid var(--redline)',
            boxShadow: '0 12px 32px rgba(0,0,0,.35)',
          }}
        >
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {n.orcaMethod && (
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--redtext)' }}>
                {t('error.orca', { method: n.orcaMethod })}
              </span>
            )}
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text4)', wordBreak: 'break-word' }}>
              {n.message}
            </span>
          </div>
          <button
            aria-label={t('error.dismiss')}
            onClick={() => onDismiss(n.id)}
            style={{
              width: 22,
              height: 22,
              flex: 'none',
              borderRadius: 5,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--muted)',
            }}
          >
            <CloseIcon size={12} stroke={2.4} />
          </button>
        </div>
      ))}
    </div>
  )
}
