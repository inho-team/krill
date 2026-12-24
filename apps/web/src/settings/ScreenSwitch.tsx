import type { HostSummary } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import type { PitterClient } from '../api/client.js'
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
 * `api`가 없으면(잠금을 풀지 않은 폰) 상태만 보이고 단추와 경고는 없다.
 */
export function ScreenSwitch({ host, api }: { host: HostSummary; api?: Pick<PitterClient['daemon'], 'setScreen'> }) {
  const { t } = useI18n()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  // 요청이 데몬에 닿은 뒤 요약이 이 값이 되기를 기다리는 중이면 요청한 켜짐 값이다.
  const [waitingFor, setWaitingFor] = useState<boolean>()
  // 실패했을 때 요약의 켜짐 값. 요약이 나중에 바뀌면 실패 문구를 지운다.
  const [failedAt, setFailedAt] = useState<boolean>()
  const screenState = host.daemon?.screen
  const enabled = screenState?.enabled

  // 요약이 요청한 값이 되면(답보다 먼저 와도) 기다림을 끝내고, 바뀌면 실패 문구를 지운다.
  // 렌더 중에 맞춰 효과 없이 처리한다.
  if (waitingFor !== undefined && enabled === waitingFor) setWaitingFor(undefined)
  if (failedAt !== undefined && enabled !== failedAt) setFailedAt(undefined)
  // 확인 패널을 연 채 켜졌으면 접는다. 나중에 꺼져도 저절로 나타나지 않게 한다.
  if (confirming && enabled) setConfirming(false)
  useEffect(() => {
    if (waitingFor === undefined) return
    const timer = setTimeout(() => {
      setWaitingFor(undefined)
      // 기다리는 동안 요약은 요청한 값의 반대다.
      setFailedAt(!waitingFor)
    }, SCREEN_SWITCH_WAIT_MS)
    return () => clearTimeout(timer)
  }, [waitingFor])

  if (!host.daemon || !screenState) return null
  const waiting = waitingFor !== undefined
  const missing = [
    ...(screenState.permission?.screen === false ? [t('screenSwitch.perm.screen')] : []),
    ...(screenState.permission?.input === false ? [t('screenSwitch.perm.input')] : []),
  ]

  const change = async (target: boolean) => {
    if (!api) return
    setConfirming(false)
    setFailedAt(undefined)
    setBusy(true)
    try {
      await api.setScreen(host.id, target)
      setWaitingFor(target)
    } catch (e) {
      if (!isDeclined(e)) setFailedAt(screenState.enabled)
    } finally {
      setBusy(false)
    }
  }
  // 다른 곳에서 먼저 켜졌으면 확인 단계는 접는다.
  const showConfirm = confirming && !screenState.enabled
  const idle = !busy && !waiting
  const usable = idle && host.daemon.state === 'connected'

  // 폰은 데몬이 끊기면 마지막 값 대신 끊겼다고 보인다.
  if (!api && host.daemon.state !== 'connected') {
    return (
      <span style={{ ...note, color: 'var(--text)' }}>{`${t('screenSwitch.name')} · ${t('daemonLink.offline')}`}</span>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <span style={{ ...note, color: 'var(--text)' }}>
          {`${t('screenSwitch.name')} · ${t(screenState.enabled ? 'screenSwitch.on' : 'screenSwitch.off')}`}
        </span>
        {(busy || waiting) && <span style={note}>{t('screenSwitch.changing')}</span>}
        {api && !showConfirm && !busy && !waiting && (
          <button
            style={btn}
            disabled={!usable}
            onClick={() => (screenState.enabled ? void change(false) : setConfirming(true))}
          >
            {t(screenState.enabled ? 'screenSwitch.turnOff' : 'screenSwitch.turnOn')}
          </button>
        )}
      </div>
      {api && showConfirm && (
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
      {failedAt !== undefined && (
        <span role="alert" style={{ ...note, color: 'var(--redtext)' }}>
          {t('screenSwitch.failed')}
        </span>
      )}
    </div>
  )
}
