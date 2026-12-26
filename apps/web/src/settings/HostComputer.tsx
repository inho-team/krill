import type { HostComputer as Status, HostSummary } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { ApiFailure, type PitterClient } from '../api/client.js'
import { useI18n, serverText } from '../i18n/index.js'

const REASONS = {
  computer_bad_code: 'hostComputer.badCode',
  computer_wrong_host: 'hostComputer.wrongHost',
  computer_no_control: 'hostComputer.noControl',
  computer_pair_failed: 'hostComputer.pairFailed',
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
const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 } as const

/** A device row in settings: turns app control on or off for that device. Other devices are turned on with a pairing code. */
export function HostComputer({
  host,
  api,
}: {
  host: HostSummary
  api: Pick<PitterClient['computer'], 'status' | 'enable' | 'disable'>
}) {
  const { t } = useI18n()
  const [status, setStatus] = useState<Status>()
  const [pairing, setPairing] = useState(false)
  const [code, setCode] = useState('')
  /** The revoke command to run on that device after turning it off. */
  const [revoke, setRevoke] = useState<string>()
  const [busy, setBusy] = useState(true)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => {
    let live = true

    api
      .status(host.id)
      .then(
        (s) => live && setStatus(s),
        (e: unknown) => live && !isDeclined(e) && setError(e instanceof Error ? e.message : String(e)),
      )
      .finally(() => {
        if (live) setBusy(false)
      })
    return () => {
      live = false
    }
  }, [api, host.id])

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    setCopied(false)
    try {
      await work()
    } catch (e) {
      if (isDeclined(e)) return
      const key = e instanceof ApiFailure ? REASONS[e.error.code as keyof typeof REASONS] : undefined
      setError(key ? t(key) : e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const enable = (given?: string) =>
    run(async () => {
      // The code is single-use. Not left on screen even after a failure.
      setCode('')
      setStatus(await api.enable(host.id, given))
      setPairing(false)
      setRevoke(undefined)
    })
  const disable = () =>
    run(async () => {
      const r = await api.disable(host.id)
      setRevoke(r.revoke)
      setStatus(await api.status(host.id))
    })
  const copy = (text: string) =>
    run(async () => {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    })
  const toggle = (on: boolean) => {
    setRevoke(undefined)
    if (!status) return void run(async () => setStatus(await api.status(host.id)))
    if (!on) return void disable()
    if (host.isLocal) return void enable()
    setPairing((p) => !p)
  }
  const command = (text: string) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <code
        className="mono"
        style={{ flex: 1, minWidth: 0, fontSize: 12, overflowWrap: 'anywhere', userSelect: 'all' }}
      >
        {text}
      </code>
      <button style={btn} onClick={() => void copy(text)}>
        {t(copied ? 'cliDevice.copied' : 'cliDevice.copy')}
      </button>
    </div>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <label style={{ ...note, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)' }}>
        <input
          type="checkbox"
          checked={status?.on ?? false}
          disabled={busy}
          onChange={(e) => toggle(e.target.checked)}
        />
        <span>{t('hostComputer.allow')}</span>
      </label>
      <span style={note}>{t('hostComputer.meaning')}</span>
      {pairing && status?.pair && (
        <>
          <span style={note}>{t('hostComputer.help')}</span>
          {command(status.pair)}
          <div style={row}>
            <input
              type="password"
              autoComplete="off"
              aria-label={t('hostComputer.code')}
              placeholder={t('hostComputer.code')}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              style={{
                flex: 1,
                minWidth: 160,
                height: 28,
                padding: '0 8px',
                borderRadius: 6,
                border: '1px solid var(--line2)',
                background: 'var(--bg)',
                color: 'var(--text)',
                fontSize: 12,
              }}
            />
            <button style={btn} disabled={busy || !code.trim()} onClick={() => void enable(code)}>
              {t('hostComputer.connect')}
            </button>
          </div>
        </>
      )}
      {status?.on && status.missing && (
        <span style={{ ...note, color: 'var(--redtext)' }}>
          {t('hostComputer.missing', {
            what: status.missing.map((m) => t(`hostComputer.${m}`)).join(', '),
          })}
        </span>
      )}
      {status?.on && status.error && (
        <span style={{ ...note, color: 'var(--redtext)' }}>{serverText(status.error)}</span>
      )}
      {revoke && (
        <>
          <span style={note}>{t('hostComputer.revoke')}</span>
          {command(revoke)}
        </>
      )}
      {error && (
        <span role="alert" style={{ ...note, color: 'var(--redtext)' }}>
          {error}
        </span>
      )}
    </div>
  )
}
