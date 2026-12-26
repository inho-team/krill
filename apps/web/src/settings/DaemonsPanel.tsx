import type { HostSummary } from '@pitter/protocol'
import { useState } from 'react'
import { UnlockButton } from '../admin/AdminGate.js'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { CliDevice } from './CliDevice.js'
import { DaemonLink } from './DaemonLink.js'
import { HostComputer } from './HostComputer.js'
import { ScreenSwitch } from './ScreenSwitch.js'

type Props = {
  hosts: HostSummary[]
  /** The Mac window. On phones and tablets, the management buttons appear only after unlocking. */
  local: boolean
  client: Pick<PitterClient, 'daemon' | 'cliDevices' | 'unlock' | 'computer'>
  /** Goes to the phone access screen. Not given on phones, where settings has a separate row. */
  onPairing?(): void
  onConnectRemote(): void
}

const card = {
  borderRadius: 12,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
} as const

/** The device list and its management. Connection state is shown regardless of the lock. Shared by the settings dialog and the phone screen. */
export function DaemonsPanel({ hosts, local, client, onPairing, onConnectRemote }: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState(() => local || !!client.unlock.gate.token())
  const btn = {
    height: 32,
    padding: '0 12px',
    borderRadius: 6,
    border: '1px solid var(--line2)',
    fontSize: 12.5,
  } as const
  return (
    <div style={card}>
      {hosts.map((h) => {
        const ok = h.state === 'connected'
        const state = ok
          ? h.isLocal
            ? t('settings.running')
            : h.latencyMs !== undefined
              ? t('settings.hostConnected', { ms: h.latencyMs })
              : t('usage.connected')
          : h.state === 'connecting'
            ? t('settings.hostConnecting')
            : t('settings.hostOffline')
        return (
          <div
            key={h.id}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: '14px 16px',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                <span style={{ fontSize: 13.5, fontWeight: 500 }}>
                  {h.isLocal ? `${t('settings.thisComputer')} · ${h.name}` : h.name}
                </span>
                {h.appVersion && (
                  <span className="mono" style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {`orca ${h.appVersion}`}
                  </span>
                )}
              </div>
              <span
                style={{
                  marginLeft: 'auto',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  color: ok ? 'var(--green)' : 'var(--muted)',
                }}
              >
                <span
                  style={{ width: 6, height: 6, borderRadius: 3, background: ok ? 'var(--green)' : 'var(--muted2)' }}
                />
                {state}
              </span>
            </div>
            {open && <DaemonLink host={h} api={client.daemon} />}
            <ScreenSwitch host={h} {...(open ? { api: client.daemon } : {})} />
            {open && !h.isLocal && <CliDevice host={h} api={client.cliDevices} />}
            {open && <HostComputer host={h} api={client.computer} />}
          </div>
        )
      })}
      {open ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '14px 16px' }}>
          <button onClick={onConnectRemote} style={btn}>
            {t('settings.connectRemote')}
          </button>
          {onPairing && (
            <button onClick={onPairing} style={btn}>
              {t('settings.pairingQr')}
            </button>
          )}
        </div>
      ) : (
        <div style={{ padding: '14px 16px' }}>
          <UnlockButton unlock={client.unlock} onOpen={() => setOpen(true)} />
        </div>
      )}
    </div>
  )
}
