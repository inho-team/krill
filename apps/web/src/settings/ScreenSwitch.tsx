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

/** The longest wait for the notice that the state changed. */
export const SCREEN_SWITCH_WAIT_MS = 10_000

/**
 * The screen viewing row in settings. On is shown only from the value the device summary reports.
 * Without `api` (a phone that is not unlocked), shows only the state, with no button or warning.
 */
export function ScreenSwitch({ host, api }: { host: HostSummary; api?: Pick<PitterClient['daemon'], 'setScreen'> }) {
  const { t } = useI18n()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  // The requested on value, while waiting for the summary to reach it after the request got to the daemon.
  const [waitingFor, setWaitingFor] = useState<boolean>()
  // The summary's on value at the time of failure. The failure text is cleared if the summary changes later.
  const [failedAt, setFailedAt] = useState<boolean>()
  const screenState = host.daemon?.screen
  const enabled = screenState?.enabled

  // Stops waiting once the summary reaches the requested value (even before the answer), and clears the failure text on a change.
  // Matched during render, without an effect.
  if (waitingFor !== undefined && enabled === waitingFor) setWaitingFor(undefined)
  if (failedAt !== undefined && enabled !== failedAt) setFailedAt(undefined)
  // If it was turned on with the confirmation panel open, collapses it, so it does not reappear by itself when turned off later.
  if (confirming && enabled) setConfirming(false)
  useEffect(() => {
    if (waitingFor === undefined) return
    const timer = setTimeout(() => {
      setWaitingFor(undefined)
      // While waiting, the summary is the opposite of the requested value.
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
  // If it was turned on elsewhere first, collapses the confirmation step.
  const showConfirm = confirming && !screenState.enabled
  const idle = !busy && !waiting
  const usable = idle && host.daemon.state === 'connected'

  // When the daemon is disconnected, phones show that instead of the last value.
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
