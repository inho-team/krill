import type { HostSummary } from '@krill/protocol'
import { useEffect, useState } from 'react'
import type { KrillClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

const btn = {
  height: 28,
  padding: '0 10px',
  borderRadius: 6,
  border: '1px solid var(--line2)',
  fontSize: 12,
  flex: 'none',
} as const
const note = { fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 } as const

/** 상태가 바뀌었다는 알림을 기다리는 최대 시간. */
export const SCREEN_SWITCH_WAIT_MS = 10_000

/**
 * 설정의 화면 보기 줄. 켜짐은 기기 요약이 알려 준 값만 보인다.
 * `api`가 없으면(폰) 상태만 보이고 단추와 경고는 없다.
 */
export function ScreenSwitch({ host, api }: { host: HostSummary; api?: Pick<KrillClient['daemon'], 'setScreen'> }) {
  const { t } = useI18n()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  // 요청이 데몬에 닿은 뒤 요약이 바뀌기를 기다리는 중이면 요청 때의 켜짐 값이다.
  const [waitingFrom, setWaitingFrom] = useState<boolean>()
  const [failed, setFailed] = useState(false)
  const screenState = host.daemon?.screen
  const enabled = screenState?.enabled

  // 요약이 바뀌면 기다림을 끝낸다(렌더 중에 맞춰 효과 없이 처리한다).
  if (waitingFrom !== undefined && enabled !== undefined && enabled !== waitingFrom) setWaitingFrom(undefined)
  useEffect(() => {
    if (waitingFrom === undefined) return
    const timer = setTimeout(() => {
      setWaitingFrom(undefined)
      setFailed(true)
    }, SCREEN_SWITCH_WAIT_MS)
    return () => clearTimeout(timer)
  }, [waitingFrom])

  if (!host.daemon || !screenState) return null
  const waiting = waitingFrom !== undefined
  const missing = [
    ...(screenState.permission?.screen === false ? [t('screenSwitch.perm.screen')] : []),
    ...(screenState.permission?.input === false ? [t('screenSwitch.perm.input')] : []),
  ]

  const change = async (target: boolean) => {
    if (!api) return
    setConfirming(false)
    setFailed(false)
    setBusy(true)
    try {
      await api.setScreen(host.id, target)
      setWaitingFrom(screenState.enabled)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const idle = !busy && !waiting
  const usable = idle && host.daemon.state === 'connected'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <span style={{ ...note, color: 'var(--text)' }}>
          {`${t('screenSwitch.name')} · ${t(screenState.enabled ? 'screenSwitch.on' : 'screenSwitch.off')}`}
        </span>
        {(busy || waiting) && <span style={note}>{t('screenSwitch.changing')}</span>}
        {api && !confirming && !busy && !waiting && (
          <button
            style={btn}
            disabled={!usable}
            onClick={() => (screenState.enabled ? void change(false) : setConfirming(true))}
          >
            {t(screenState.enabled ? 'screenSwitch.turnOff' : 'screenSwitch.turnOn')}
          </button>
        )}
      </div>
      {api && confirming && (
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span style={note}>{t('screenSwitch.warn')}</span>
          <button style={btn} disabled={!usable} onClick={() => void change(true)}>
            {t('screenSwitch.confirmYes')}
          </button>
          <button style={btn} onClick={() => setConfirming(false)}>
            {t('add.cancel')}
          </button>
        </div>
      )}
      {screenState.enabled && missing.length > 0 && (
        <span style={note}>{t('screenSwitch.permission', { names: missing.join(', ') })}</span>
      )}
      {failed && (
        <span role="alert" style={{ ...note, color: 'var(--redtext)' }}>
          {t('screenSwitch.failed')}
        </span>
      )}
    </div>
  )
}
