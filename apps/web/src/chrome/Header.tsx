import { useI18n } from '../i18n/index.js'
import { GearIcon, SidePanelIcon } from '../theme/icons.js'

/** 헤더(h48, 4.0.2절). Needs you 알약은 0이면 숨긴다(B1a 판단, B1b에서 채움). */
export function Header({
  needsYou,
  onNeedsYou,
  onSettings,
  onLeft,
  onRight,
}: {
  needsYou: number
  onNeedsYou?(): void
  onSettings(): void
  /** 패널이 서랍일 때만 준다. */
  onLeft?(): void
  onRight?(): void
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
      {onLeft && <PanelButton side="left" label={t('panel.openLeft')} onClick={onLeft} />}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: onLeft ? undefined : 236 }}>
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
      {onRight && <PanelButton side="right" label={t('panel.openRight')} onClick={onRight} />}
    </header>
  )
}

/** 서랍을 여는 44×44 버튼. 헤더 여백 안쪽으로 당겨 아이콘을 줄에 맞춘다. */
function PanelButton({ side, label, onClick }: { side: 'left' | 'right'; label: string; onClick(): void }) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      style={{
        width: 44,
        height: 44,
        flex: 'none',
        [side === 'left' ? 'marginLeft' : 'marginRight']: -12,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--text3)',
      }}
    >
      <SidePanelIcon size={18} side={side} />
    </button>
  )
}
