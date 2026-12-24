import type { EngineUsage, UsageWindow } from '@pitter/protocol'
import { EngineMark } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { barColor, clampPercent } from './appearance.js'
import { planText, resetText } from './usage-text.js'
import { useNow } from './useNow.js'

/** 사용량 막대 하나(4.9절: 라벨·% 줄, h6 막대, 리셋 문구). compact는 모바일(5.13절: 리셋이 라벨 옆). */
export function UsageBar({ w, compact }: { w: UsageWindow; compact?: boolean }) {
  const { t } = useI18n()
  const pct = clampPercent(w.usedPercent)
  const color = barColor(pct)
  const now = useNow(30_000)
  const reset = resetText(t, w, now)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', fontSize: compact ? 12.5 : 12, color: 'var(--text3)' }}>
        <span>{t(`usage.window.${w.kind}`)}</span>
        {compact && reset && <span style={{ marginLeft: 8, fontSize: 11.5, color: 'var(--muted)' }}>{reset}</span>}
        <span className="mono" style={{ marginLeft: 'auto', fontWeight: 500, color }}>
          {pct}%
        </span>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: 'var(--line)', overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 3, background: color }} />
      </div>
      {!compact && reset && <span style={{ fontSize: 11, color: 'var(--muted)' }}>{reset}</span>}
    </div>
  )
}

/** 엔진 카드 머리: 표식 · 이름 · 상태 · 요금제. */
export function EngineHead({ e, size }: { e: EngineUsage; size: number }) {
  const { t } = useI18n()
  const ok = e.status === 'ok'
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <EngineMark
        agent={e.engine}
        size={size}
        style={{ borderRadius: size >= 36 ? 9 : 8, fontSize: size >= 36 ? 16 : 14 }}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: size >= 36 ? 14.5 : 15, fontWeight: 600 }}>{t(`engine.${e.engine}`)}</span>
          <span
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 12,
              color: ok ? 'var(--green)' : 'var(--muted)',
            }}
          >
            <span style={{ width: 6, height: 6, borderRadius: 3, background: ok ? 'var(--green)' : 'var(--muted2)' }} />
            {ok ? t('usage.connected') : t('usage.notConnected')}
          </span>
        </span>
        {(e.plan || e.error) && (
          <span
            style={{
              fontSize: 12,
              color: 'var(--muted)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={e.error}
          >
            {e.plan ? planText(e.plan) : e.error}
          </span>
        )}
      </div>
    </div>
  )
}
