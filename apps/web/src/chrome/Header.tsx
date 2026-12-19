import { useI18n } from '../i18n/index.js'
import { GearIcon } from '../theme/icons.js'

/** 헤더(h48, 4.0.2절). Needs you 알약은 0이면 숨긴다(B1a 판단, B1b에서 채움). */
export function Header({
  needsYou,
  onNeedsYou,
  onSettings,
}: {
  needsYou: number
  onNeedsYou?(): void
  onSettings(): void
}) {
  const { t } = useI18n()
  return (
    <header
      style={{
        boxSizing: 'content-box',
        height: 48,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '0 16px',
        borderBottom: '1px solid var(--line)',
        background: 'var(--panel)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: 236 }}>
        <img src="./krill-mark.svg" alt="krill logo" style={{ width: 34, height: 20, objectFit: 'contain' }} />
        <strong style={{ fontSize: 14 }}>krill</strong>
      </div>
      <div style={{ flex: 1 }} />
      {needsYou > 0 && (
        <button
          aria-label={t('header.needsYou', { count: needsYou })}
          onClick={onNeedsYou}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 10px',
            borderRadius: 999,
            background: 'var(--redbg)',
            color: 'var(--redtext)',
            fontSize: 12,
            fontWeight: 500,
          }}
        >
          <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#F2685E' }} />
          {t('header.needsYou', { count: needsYou })}
        </button>
      )}
      <button
        aria-label={t('header.settings')}
        title={t('header.settings')}
        onClick={onSettings}
        style={{
          width: 32,
          height: 32,
          borderRadius: 8,
          border: '1px solid var(--line2)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text3)',
        }}
      >
        <GearIcon size={16} />
      </button>
    </header>
  )
}
