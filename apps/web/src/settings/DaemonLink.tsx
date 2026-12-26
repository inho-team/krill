import type { HostSummary } from '@pitter/protocol'
import { useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { ApiFailure, type PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

const REASONS = {
  daemon_bad_code: 'daemonLink.badCode',
  daemon_not_tailnet: 'daemonLink.notTailnet',
  daemon_refused: 'daemonLink.refused',
  daemon_unreachable: 'daemonLink.unreachable',
  daemon_update_failed: 'daemonLink.updateFailed',
  daemon_update_reverted: 'daemonLink.updateReverted',
  daemon_update_timeout: 'daemonLink.updateTimeout',
  daemon_update_older: 'daemonLink.updateOlder',
} as const

const btn = {
  height: 28,
  padding: '0 10px',
  borderRadius: 6,
  border: '1px solid var(--line2)',
  fontSize: 12,
  flex: 'none',
} as const
const note = { fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 } as const

/** A device row in settings: attaches and detaches that device's Pitter daemon. */
export function DaemonLink({
  host,
  api,
}: {
  host: HostSummary
  api: Pick<PitterClient['daemon'], 'link' | 'unlink' | 'update'>
}) {
  const { t } = useI18n()
  const [step, setStep] = useState<'idle' | 'code' | 'confirm'>('idle')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await work()
      setStep('idle')
    } catch (e) {
      const key = e instanceof ApiFailure ? REASONS[e.error.code as keyof typeof REASONS] : undefined
      if (!isDeclined(e)) setError(key ? t(key) : e instanceof Error ? e.message : String(e))
    } finally {
      // The code is single-use. Not left on screen even after a failure.
      setCode('')
      setBusy(false)
    }
  }
  const go = (next: typeof step) => {
    setStep(next)
    setCode('')
    setError(undefined)
  }

  const { daemon } = host
  // Shown as in progress right after the press, even before the server sends the state.
  const updating = daemon?.update === 'updating' || (busy && step === 'idle')
  const canLink = !daemon || daemon.reason === 'unauthorized'
  const state = !daemon
    ? undefined
    : updating
      ? t('daemonLink.updating')
      : daemon.state === 'connected'
        ? t(daemon.terminals === false ? 'daemonLink.connectedScreen' : 'daemonLink.connected')
        : daemon.state === 'connecting'
          ? t('daemonLink.connecting')
          : t(daemon.reason === 'unauthorized' ? 'daemonLink.revoked' : 'daemonLink.offline')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        {state && (
          <span style={{ ...note, color: daemon?.state === 'connected' ? 'var(--green)' : 'var(--muted)' }}>
            {state}
          </span>
        )}
        {step === 'idle' && canLink && (
          <button style={btn} onClick={() => go('code')}>
            {t('daemonLink.start')}
          </button>
        )}
        {step === 'idle' && !updating && daemon?.update === 'available' && (
          <button style={btn} onClick={() => void run(() => api.update(host.id))}>
            {t('daemonLink.update')}
          </button>
        )}
        {step === 'idle' && daemon && !updating && (
          <button style={btn} onClick={() => go('confirm')}>
            {t('daemonLink.unlink')}
          </button>
        )}
      </div>
      {step === 'idle' && !updating && daemon?.update === 'available' && (
        <span style={note}>
          {t(daemon?.terminals === false ? 'daemonLink.updateHelpScreen' : 'daemonLink.updateHelp')}
        </span>
      )}
      {step === 'idle' && daemon?.update === 'manual' && <span style={note}>{t('daemonLink.updateManual')}</span>}
      {step === 'idle' && daemon?.update === 'app_older' && <span style={note}>{t('daemonLink.appOlder')}</span>}
      {step === 'code' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run(() => api.link(host.id, code.trim()))
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <span style={note}>{t('daemonLink.help')}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="mono"
              aria-label={t('daemonLink.code')}
              placeholder="krill-daemon://"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              data-private-input=""
              value={code}
              disabled={busy}
              onChange={(e) => setCode(e.target.value)}
              style={{
                flex: 1,
                minWidth: 0,
                height: 28,
                boxSizing: 'border-box',
                padding: '0 8px',
                borderRadius: 6,
                border: '1px solid var(--line2)',
                background: 'var(--bg)',
                color: 'var(--text)',
                fontSize: 12,
              }}
            />
            <button type="submit" style={btn} disabled={busy || !code.trim()}>
              {t('daemonLink.link')}
            </button>
            <button type="button" style={btn} disabled={busy} onClick={() => go('idle')}>
              {t('add.cancel')}
            </button>
          </div>
        </form>
      )}
      {step === 'confirm' && (
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span style={note}>{t(daemon?.terminals === false ? 'daemonLink.confirmScreen' : 'daemonLink.confirm')}</span>
          <button style={btn} disabled={busy} onClick={() => void run(() => api.unlink(host.id))}>
            {t('daemonLink.confirmYes')}
          </button>
          <button style={btn} disabled={busy} onClick={() => go('idle')}>
            {t('add.cancel')}
          </button>
        </div>
      )}
      {error && (
        <span role="alert" style={{ ...note, color: 'var(--redtext)' }}>
          {error}
        </span>
      )}
    </div>
  )
}
