import type { ReactNode } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

type Props = { store: PitterStore; hostId: string; terminalId: string }

/** 데몬이 다시 시작하는 사이 출력이 빠졌을 때 터미널 위에 뜨는 띠. 닫으면 그 탭에서는 다시 뜨지 않는다. */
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

/** Pitter 데몬과 끊긴 동안 그 터미널 위에 뜨는 띠. 마지막 화면은 그대로 둔다. */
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
