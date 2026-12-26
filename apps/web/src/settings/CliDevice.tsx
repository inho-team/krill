import type { CliDevice as Device, CliInstall, HostSummary } from '@pitter/protocol'
import { useCallback, useEffect, useState } from 'react'
import { isDeclined, isLocked } from '../admin/unlock.js'
import { ApiFailure, type PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

const REASONS = {
  cli_tailscale_missing: 'cliDevice.tailscaleMissing',
  cli_tailscale_error: 'cliDevice.tailscaleError',
  cli_port_busy: 'cliDevice.portBusy',
  cli_no_bundle: 'cliDevice.noBundle',
} as const
/** How often to ask whether it was registered while the install command is shown. */
const POLL_MS = 2000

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

/** A device row in settings: installs the pitter command on that device, changes its allowed scope, and revokes it. */
export function CliDevice({ host, api }: { host: HostSummary; api: PitterClient['cliDevices'] }) {
  const { t } = useI18n()
  const [device, setDevice] = useState<Device>()
  /** The install command being shown. since is the registration time then; a different one means a new registration. */
  const [shown, setShown] = useState<CliInstall & { since: number | undefined }>()
  const [left, setLeft] = useState(0)
  const [ask, setAsk] = useState<'everywhere' | 'revoke'>()
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<string>()
  const [error, setError] = useState<string>()
  /** It got locked while waiting, so the registration cannot be seen. */
  const [locked, setLocked] = useState(false)

  const find = useCallback(
    async (quiet = false) => (await api.list({ quiet })).find((d) => d.hostId === host.id),
    [api, host.id],
  )

  useEffect(() => {
    if (!host.isLocal)
      find().then(setDevice, (e: unknown) => !isDeclined(e) && setError(e instanceof Error ? e.message : String(e)))
  }, [host.isLocal, find])

  useEffect(() => {
    if (!shown) return
    let blocked = false
    const tick = setInterval(() => {
      const ms = shown.expiresAt - Date.now()
      setLeft(Math.ceil(ms / 1000))
      if (ms > 0) return
      setShown(undefined)
      if (!blocked) setError(t('cliDevice.expired'))
    }, 1000)
    const poll = setInterval(() => {
      find(true)
        .then((d) => {
          setDevice(d)
          blocked = false
          setLocked(false)
          if (d && d.createdAt !== shown.since) setShown(undefined)
        })
        .catch((e: unknown) => {
          if (!isLocked(e)) return
          blocked = true
          setLocked(true)
        })
    }, POLL_MS)
    return () => {
      clearInterval(tick)
      clearInterval(poll)
    }
  }, [shown, find, t])

  if (host.isLocal) return null

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    setCopied(undefined)
    try {
      await work()
      setAsk(undefined)
    } catch (e) {
      const key = e instanceof ApiFailure ? REASONS[e.error.code as keyof typeof REASONS] : undefined
      if (!isDeclined(e)) setError(key ? t(key) : e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const install = () =>
    run(async () => {
      const made = await api.install(host.id)
      setLeft(Math.ceil((made.expiresAt - Date.now()) / 1000))
      setShown({ ...made, since: device?.createdAt })
    })
  const everywhere = (on: boolean) =>
    run(async () => {
      await api.setEverywhere(host.id, on)
      setDevice(await find())
    })
  const revoke = () =>
    run(async () => {
      await api.revoke(host.id)
      setShown(undefined)
      setDevice(await find())
    })
  const check = () =>
    run(async () => {
      const d = await find()
      setDevice(d)
      setLocked(false)
      if (d && d.createdAt !== shown?.since) setShown(undefined)
    })
  const copy = (text: string) =>
    run(async () => {
      await navigator.clipboard.writeText(text)
      setCopied(text)
    })
  const date = (ms: number) => new Date(ms).toLocaleString()

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={row}>
        {device && (
          <span style={note}>
            {t('cliDevice.registered', { time: date(device.createdAt) })}
            {' · '}
            {device.lastUsedAt === null
              ? t('cliDevice.unused')
              : t('cliDevice.lastUsed', { time: date(device.lastUsedAt) })}
          </span>
        )}
        {!shown && (
          <button style={btn} disabled={busy} onClick={() => void install()}>
            {t(device ? 'cliDevice.reinstall' : 'cliDevice.install')}
          </button>
        )}
        {device && ask !== 'revoke' && (
          <button style={btn} disabled={busy} onClick={() => setAsk('revoke')}>
            {t('cliDevice.revoke')}
          </button>
        )}
      </div>
      {shown && (
        <>
          <span style={note}>
            {t('cliDevice.help', { left: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}
          </span>
          {(['mac', 'windows'] as const).map((os) => (
            <div key={os} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ ...note, width: 130, flex: 'none' }}>{t(`cliDevice.${os}`)}</span>
              <code
                className="mono"
                style={{ flex: 1, minWidth: 0, fontSize: 12, overflowWrap: 'anywhere', userSelect: 'all' }}
              >
                {shown[os]}
              </code>
              <button style={btn} onClick={() => void copy(shown[os])}>
                {t(copied === shown[os] ? 'cliDevice.copied' : 'cliDevice.copy')}
              </button>
            </div>
          ))}
        </>
      )}
      {locked && (
        <div style={row}>
          <button style={btn} disabled={busy} onClick={() => void check()}>
            {t('lock.recheck')}
          </button>
        </div>
      )}
      {device && (
        <label style={{ ...note, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)' }}>
          <input
            type="checkbox"
            checked={device.everywhere}
            disabled={busy}
            onChange={(e) => (e.target.checked ? setAsk('everywhere') : void everywhere(false))}
          />
          <span>{t('cliDevice.everywhere')}</span>
        </label>
      )}
      {ask && (
        <div style={row}>
          <span style={note}>{t(ask === 'revoke' ? 'cliDevice.revokeConfirm' : 'cliDevice.everywhereConfirm')}</span>
          <button style={btn} disabled={busy} onClick={() => void (ask === 'revoke' ? revoke() : everywhere(true))}>
            {t(ask === 'revoke' ? 'cliDevice.revokeYes' : 'cliDevice.everywhereYes')}
          </button>
          <button style={btn} disabled={busy} onClick={() => setAsk(undefined)}>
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
