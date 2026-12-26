import type { ReactNode } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

type Props = { store: PitterStore; hostId: string; terminalId: string }

/** The bar above a terminal when output was missed while the daemon restarted. Once closed, it does not appear again in that tab. */
export function GapBanner({ store, hostId, terminalId }: Props) {
  const { t } = useI18n()
  const gap = usePitter(store, (s) => s.gaps[`${hostId}\u0000${terminalId}`])
  if (gap !== 'shown') return null
  return (
    <Strip>
      <span>{t('term.gap')}</span>
      <button
        onClick={() => store.dismissGap({ hostId, terminalId })}
        style={{
          marginLeft: 'auto',
          flex: 'none',
          height: 24,
          padding: '0 10px',
          borderRadius: 6,
          border: '1px solid var(--line3)',
          color: 'var(--text)',
          fontSize: 12,
        }}
      >
        {t('term.dismiss')}
      </button>
    </Strip>
  )
}

/** The bar above a terminal while disconnected from the Pitter daemon. The last screen stays as it is. */
export function DaemonBanner({ store, hostId, terminalId }: Props) {
  const { t } = useI18n()
  const daemon = usePitter(store, (s) => s.hosts.find((h) => h.id === hostId)?.daemon)
  if (!terminalId.startsWith('krill:') || daemon?.state !== 'disconnected') return null
  return <Strip>{t(daemon.reason === 'unauthorized' ? 'term.daemonRefused' : 'term.daemonLost')}</Strip>
}

function Strip({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      style={{
        flex: 'none',
        minHeight: 32,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '4px 12px 4px 20px',
        borderBottom: '1px solid var(--line)',
        background: 'var(--amberrow)',
        color: 'var(--text3)',
        fontSize: 12,
      }}
    >
      {children}
    </div>
  )
}
