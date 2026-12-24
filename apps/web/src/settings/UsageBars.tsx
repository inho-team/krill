import type { EngineUsage, UsageWindow } from '@pitter/protocol'
import { EngineMark } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { barColor, clampPercent } from './appearance.js'
import { planText, resetText } from './usage-text.js'
import { useNow } from './useNow.js'
import './usage.css'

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
      {/* 초기화 시각을 몰라도 줄은 남겨 막대가 서로 맞게 한다. */}
      {!compact && <span className="usage-reset">{reset}</span>}
    </div>
  )
}

/** 엔진 카드 머리: 표식 · 이름 · 상태 · 요금제. steady면 요금제를 몰라도 그 줄을 남긴다. */
export function EngineHead({ e, size, steady }: { e: EngineUsage; size: number; steady?: boolean }) {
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
        <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 }}>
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
        {(steady || e.plan || e.error) && (
          <span
            style={{
              fontSize: 12,
              minHeight: '1.5em',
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

/** 주간은 늘 왼쪽, 5시간은 늘 오른쪽. 월간은 주간이 없는 요금제에서 그 자리를 쓴다. */
export function usageSlots(windows: UsageWindow[]): [UsageWindow | undefined, UsageWindow | undefined] {
  const of = (kind: UsageWindow['kind']) => windows.find((w) => w.kind === kind)
  const long = of('weekly') ?? of('monthly')
  return [long, of('session') ?? (long?.kind === 'weekly' ? of('monthly') : undefined)]
}

/** 설정의 엔진 카드. 요금제나 한도가 없어도 자리를 두어 카드끼리 높이와 막대가 맞는다. */
export function UsageCard({ e }: { e: EngineUsage }) {
  const { t } = useI18n()
  const slots = usageSlots(e.windows)
  return (
    <div className="usage-card">
      <EngineHead e={e} size={36} steady />
      <div className="usage-slots">
        {slots.some(Boolean) ? (
          slots.map((w, i) => (w ? <UsageBar key={w.kind} w={w} /> : <div key={i} className="usage-slot" />))
        ) : (
          <>
            <div className="usage-slot">{t('usage.none')}</div>
            <div className="usage-slot" />
          </>
        )}
      </div>
    </div>
  )
}
