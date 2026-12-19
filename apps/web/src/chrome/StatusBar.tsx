import { useI18n } from '../i18n/index.js'
import { OpenTerminalsIcon, PlugIcon } from '../theme/icons.js'

/** 상태 표시줄(h30, 4.0.6절). B1a: 버전, 열린 터미널, 연결된 원격 기기. 사용량·caffeinate·서버는 다음 묶음. */
export function StatusBar({
  version,
  openTerminals,
  remoteConnected,
}: {
  version: string
  openTerminals: number
  remoteConnected: number
}) {
  const { t } = useI18n()
  const btn = {
    height: 26,
    padding: '0 7px',
    borderRadius: 6,
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    color: 'var(--text3)',
  } as const
  return (
    <footer
      style={{
        boxSizing: 'content-box',
        position: 'relative',
        height: 30,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 16,
        padding: '0 10px 0 14px',
        borderTop: '1px solid var(--line)',
        background: 'var(--panel)',
        fontSize: 11,
        color: 'var(--muted)',
      }}
    >
      <span className="mono">{t('status.version', { version })}</span>
      <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 2 }}>
        <span
          title={t('status.openTerminals', { count: openTerminals })}
          aria-label={t('status.openTerminals', { count: openTerminals })}
          style={btn}
        >
          <OpenTerminalsIcon size={16} />
          <span style={{ fontSize: 12 }}>{openTerminals}</span>
        </span>
        <span
          title={t('status.remote', { count: remoteConnected })}
          aria-label={t('status.remote', { count: remoteConnected })}
          style={btn}
        >
          <PlugIcon size={16} />
          <span style={{ fontSize: 12 }}>{remoteConnected}</span>
        </span>
      </span>
    </footer>
  )
}
