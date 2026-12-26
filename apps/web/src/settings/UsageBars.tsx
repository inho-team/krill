import type { EngineUsage, UsageWindow } from '@pitter/protocol'
import { EngineMark } from '../agent/EngineMark.js'
import { useI18n, serverText } from '../i18n/index.js'
import { barColor, clampPercent } from './appearance.js'
import { planText, resetText } from './usage-text.js'
import { useNow } from './useNow.js'
import './usage.css'

/** One usage bar (section 4.9: label and % row, h6 bar, reset text). compact is mobile (section 5.13: reset beside the label). */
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
      {/* Keeps the row even when the reset time is unknown so the bars line up. */}
      {!compact && <span className="usage-reset">{reset}</span>}
    </div>
  )
}

/** Engine card header: mark, name, state, plan. With steady, keeps that row even when the plan is unknown. */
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
            title={serverText(e.error)}
          >
            {e.plan ? planText(e.plan) : serverText(e.error)}
          </span>
        )}
      </div>
    </div>
  )
}

/** Weekly is always on the left and 5-hour on the right. Monthly takes the weekly place on plans without a weekly limit. */
export function usageSlots(windows: UsageWindow[]): [UsageWindow | undefined, UsageWindow | undefined] {
  const of = (kind: UsageWindow['kind']) => windows.find((w) => w.kind === kind)
  const long = of('weekly') ?? of('monthly')
  return [long, of('session') ?? (long?.kind === 'weekly' ? of('monthly') : undefined)]
}

/** The engine card in settings. Space is reserved even without a plan or limits, so the cards match in height and bars. */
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
