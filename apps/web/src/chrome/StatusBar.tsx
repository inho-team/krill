import type { HostUsage } from '@pitter/protocol'
import type { ReactNode } from 'react'
import { EngineMark } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { clampPercent } from '../settings/appearance.js'
import { useNow } from '../settings/useNow.js'
import { agoText, barEngines, chipTitle } from '../settings/usage-text.js'
import { PhoneIcon, RefreshIcon, ServerIcon } from '../theme/icons.js'

type Props = {
  floating?: React.ReactNode
  /** 절전 방지, 리소스, 포트, 업데이트(MachineTools). */
  tools?: ReactNode
  remoteConnected: number
  /** 칩에 보일 기기의 사용량(이 컴퓨터, 없으면 처음 연결된 기기). */
  usage?: HostUsage | undefined
  updatedAt?: number | undefined
  refreshing?: boolean
  onUsage?(): void
  onRefresh?(): void
  onDaemons?(): void
  onPhone?(): void
}

/** 상태 표시줄(h34): 사용량 칩·새로고침 | 절전 방지, 리소스, 포트, 업데이트, 폰 접속, 원격 기기. 확인 필요와 설정은 왼쪽 아이콘 줄에 있다. */
export function StatusBar({
  floating,
  tools,
  remoteConnected,
  usage,
  updatedAt,
  refreshing,
  onUsage,
  onRefresh,
  onDaemons,
  onPhone,
}: Props) {
  const { t } = useI18n()
  const now = useNow(30_000)
  const btn = {
    height: 26,
    padding: '0 7px',
    borderRadius: 6,
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    color: 'var(--text3)',
  } as const
  const refreshTitle = updatedAt
    ? t('usage.updated', { ago: agoText(t, Math.max(0, now - updatedAt)) })
    : t('usage.refresh')
  return (
    <footer
      style={{
        boxSizing: 'content-box',
        position: 'relative',
        height: 34,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 20,
        padding: '0 14px',
        borderTop: '1px solid var(--line)',
        background: 'var(--panel)',
        fontSize: 11,
        color: 'var(--muted)',
      }}
    >
      {usage && usage.engines.length > 0 && (
        <span style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {barEngines(usage.engines).map((e) => {
            const w = e.status === 'ok' ? e.windows[0] : undefined
            const pct = w ? clampPercent(w.usedPercent) : undefined
            const title = chipTitle(t, e)
            return (
              <button
                key={e.engine}
                title={title}
                aria-label={title}
                onClick={onUsage}
                style={{ height: 26, display: 'flex', alignItems: 'center', gap: 6, padding: '0 2px', borderRadius: 6 }}
              >
                <EngineMark agent={e.engine} size={14} />
                <span style={{ display: 'flex', alignItems: 'baseline' }}>
                  <span
                    data-pct
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: pct !== undefined && pct >= 80 ? 'var(--redtext)' : 'var(--text)',
                    }}
                  >
                    {pct ?? '–'}
                  </span>
                  {pct !== undefined && <span style={{ fontSize: 10, fontWeight: 500, marginLeft: 1 }}>%</span>}
                </span>
              </button>
            )
          })}
          <button
            title={refreshTitle}
            aria-label={refreshTitle}
            onClick={onRefresh}
            disabled={refreshing}
            style={{
              width: 22,
              height: 22,
              borderRadius: 6,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--muted)',
            }}
          >
            <RefreshIcon size={13} />
          </button>
        </span>
      )}
      <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
        {floating}
        {tools}
        <button
          data-screen="phone"
          title={t('remote.title')}
          aria-label={t('remote.title')}
          onClick={onPhone}
          style={btn}
        >
          <PhoneIcon size={16} />
        </button>
        <button
          title={t('status.remote', { count: remoteConnected })}
          aria-label={t('status.remote', { count: remoteConnected })}
          onClick={onDaemons}
          style={btn}
        >
          <ServerIcon size={16} />
          <span style={{ fontSize: 12 }}>{remoteConnected}</span>
        </button>
      </span>
    </footer>
  )
}
