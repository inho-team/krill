import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

/** 폰이 이 터미널을 폰 크기로 맞춰 둔 동안 데스크톱 칸 위에 뜨는 띠. Restore로 바로 되돌린다. */
export function PhoneFitBanner({
  store,
  hostId,
  terminalId,
}: {
  store: PitterStore
  hostId: string
  terminalId: string
}) {
  const { t } = useI18n()
  const fit = usePitter(store, (s) => s.fits[`${hostId}\u0000${terminalId}`])
  if (!fit) return null
  return (
    <div
      data-phone-fit
      style={{
        flex: 'none',
        height: 32,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '0 12px 0 20px',
        borderBottom: '1px solid var(--line)',
        background: 'var(--amberrow)',
        color: 'var(--text3)',
        fontSize: 12,
      }}
    >
      <span className="mono">{t('term.phoneSize', { cols: fit.cols ?? '?', rows: fit.rows ?? '?' })}</span>
      <button
        onClick={() => store.restoreTerminal({ hostId, terminalId })}
        style={{
          marginLeft: 'auto',
          height: 24,
          padding: '0 10px',
          borderRadius: 6,
          border: '1px solid var(--line3)',
          color: 'var(--text)',
          fontSize: 12,
        }}
      >
        {t('term.restore')}
      </button>
    </div>
  )
}
