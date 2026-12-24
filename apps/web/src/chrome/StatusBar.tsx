import type { HostUsage } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { EngineMark } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { clampPercent } from '../settings/appearance.js'
import { useNow } from '../settings/useNow.js'
import { agoText, barEngines, chipTitle } from '../settings/usage-text.js'
import { CupIcon, OpenTerminalsIcon, PlugIcon, RefreshIcon } from '../theme/icons.js'

type Props = {
  version: string
  openTerminals: number
  remoteConnected: number
  /** 칩에 보일 기기의 사용량(이 컴퓨터, 없으면 처음 연결된 기기). */
  usage?: HostUsage | undefined
  updatedAt?: number | undefined
  refreshing?: boolean
  onUsage?(): void
  onRefresh?(): void
  onDaemons?(): void
}

/** 상태 표시줄(h34, 4.0.6절): 버전, 사용량 칩·새로고침 | caffeinate, 열린 터미널, 원격 기기. 실행 중 서버는 브라우저 탭 묶음. */
export function StatusBar({
  version,
  openTerminals,
  remoteConnected,
  usage,
  updatedAt,
  refreshing,
  onUsage,
  onRefresh,
  onDaemons,
}: Props) {
  const { t } = useI18n()
  const caffeinate = useCaffeinate()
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
        padding: '0 14px 0 18px',
        borderTop: '1px solid var(--line)',
        background: 'var(--panel)',
        fontSize: 11,
        color: 'var(--muted)',
      }}
    >
      <span className="mono">{t('status.version', { version })}</span>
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
                      color: pct !== undefined && pct >= 80 ? '#F2685E' : 'var(--text)',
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
        {caffeinate.available && (
          <button
            title={t(caffeinate.on ? 'caffeinate.on' : 'caffeinate.off')}
            aria-label={t(caffeinate.on ? 'caffeinate.on' : 'caffeinate.off')}
            aria-pressed={caffeinate.on}
            onClick={caffeinate.toggle}
            style={{
              ...btn,
              color: caffeinate.on ? 'var(--accent)' : 'var(--muted)',
              background: caffeinate.on ? 'var(--active)' : 'transparent',
            }}
          >
            <CupIcon size={16} />
          </button>
        )}
        <span
          title={t('status.openTerminals', { count: openTerminals })}
          aria-label={t('status.openTerminals', { count: openTerminals })}
          style={btn}
        >
          <OpenTerminalsIcon size={16} />
          <span style={{ fontSize: 12 }}>{openTerminals}</span>
        </span>
        <button
          title={t('status.remote', { count: remoteConnected })}
          aria-label={t('status.remote', { count: remoteConnected })}
          onClick={onDaemons}
          style={btn}
        >
          <PlugIcon size={16} />
          <span style={{ fontSize: 12 }}>{remoteConnected}</span>
        </button>
      </span>
    </footer>
  )
}

/** 데스크톱 앱(preload)이 caffeinate를 줄 때만 쓴다. 브라우저·폰에는 버튼이 없다. */
function useCaffeinate(): { available: boolean; on: boolean; toggle(): void } {
  const api = window.pitter?.caffeinate
  const [on, setOn] = useState(true)
  useEffect(() => {
    let live = true
    api?.get().then(
      (v) => live && setOn(v),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [api])
  return {
    available: api !== undefined,
    on,
    toggle: () => {
      if (!api) return
      const want = !on
      setOn(want)
      api.set(want).then(setOn, () => setOn(!want))
    },
  }
}
