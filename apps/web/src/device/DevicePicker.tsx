import type { DeviceListResponse, EmulatorDeviceSummary } from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import { useDeviceOpening } from './opening.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame, ghostBtn, input } from '../team/DialogFrame.js'
import { PhoneIcon } from '../theme/icons.js'

/** The official tools for creating and starting emulators. Pitter does not install them itself. */
const STUDIO_URL = 'https://developer.android.com/studio'

/** The search field appears only with more devices than this. */
const SEARCH_FROM = 6

/**
 * Device picker (+ menu → New simulator). Shows only the simulators and emulators of the computer running Pitter,
 * by platform, with their on/off state. Choosing one opens a device tab and closes this.
 */
export function DevicePicker({
  store,
  onClose,
  manual = false,
}: {
  manual?: boolean
  store: PitterStore
  onClose(): void
}) {
  const { t } = useI18n()
  const hostId = usePitter(store, (s) => s.hosts.find((h) => h.isLocal && h.state === 'connected')?.id)
  const [query, setQuery] = useState('')
  const { loaded, pick } = useDeviceOpening(store, hostId, manual, onClose)

  return (
    <DialogFrame
      title={t('device.pick.title')}
      maxWidth={440}
      zIndex={40}
      onClose={onClose}
      footer={
        <button onClick={onClose} style={ghostBtn}>
          {t('device.cancel')}
        </button>
      }
    >
      <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {!hostId && <Muted>{t('device.pick.noHosts')}</Muted>}
        {hostId && !loaded && <Muted>{t('device.pick.loading')}</Muted>}
        {loaded?.error && <Muted>{loaded.error}</Muted>}
        {loaded?.missing && <Muted>{t('settings.emulatorMissing')}</Muted>}
        {loaded?.list && (
          <>
            {loaded.list.devices.length > SEARCH_FROM && (
              <input
                type="search"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label={t('device.pick.search')}
                placeholder={t('device.pick.search')}
                style={{ ...input, width: '100%' }}
              />
            )}
            <Group
              label={t('device.ios')}
              availability={loaded.list.ios}
              devices={loaded.list.devices.filter((d) => d.platform === 'ios')}
              query={query}
              onPick={pick}
            />
            <Group
              label={t('device.android')}
              availability={loaded.list.android}
              devices={loaded.list.devices.filter((d) => d.platform === 'android')}
              query={query}
              onPick={pick}
              missing={<NoSdk />}
            />
          </>
        )}
      </div>
    </DialogFrame>
  )
}

function Muted({ children }: { children: string }) {
  return <div style={{ fontSize: 12.5, color: 'var(--muted)', wordBreak: 'keep-all' }}>{children}</div>
}

function NoSdk() {
  const { t } = useI18n()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 10 }}>
      <Muted>{t('device.noSdk')}</Muted>
      <a
        href={STUDIO_URL}
        target="_blank"
        rel="noopener noreferrer"
        style={{ ...ghostBtn, display: 'flex', alignItems: 'center', color: 'var(--text)', textDecoration: 'none' }}
      >
        {t('device.getStudio')}
      </a>
    </div>
  )
}

function Group(p: {
  label: string
  availability: DeviceListResponse['ios']
  devices: EmulatorDeviceSummary[]
  query: string
  onPick(d: EmulatorDeviceSummary): void
  /** The guidance shown instead of orca's reason when unavailable. */
  missing?: ReactNode
}) {
  const { t } = useI18n()
  // Even for an unavailable platform, shows the reason orca gave (for example, no Xcode).
  if (!p.availability.available && !p.availability.message && !p.missing && p.devices.length === 0) return null
  const found = searchDevices(p.devices, p.query)
  const { used, other, unavailable } = groupDevices(found)
  const row = (d: EmulatorDeviceSummary) => <DeviceRow key={d.id} device={d} onPick={() => p.onPick(d)} />
  return (
    <div role="group" aria-label={p.label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div className="lbl" style={{ padding: '0 2px 2px' }}>
        {p.label}
      </div>
      {!p.availability.available && (p.missing ?? (p.availability.message && <Muted>{p.availability.message}</Muted>))}
      {p.availability.available && p.devices.length === 0 && <Muted>{t('device.pick.empty')}</Muted>}
      {p.devices.length > 0 && found.length === 0 && <Muted>{t('device.pick.none')}</Muted>}
      {used.map(row)}
      {/* With only one group, it gets no name. */}
      {used.length > 0 && other.length > 0 && <Sub>{t('device.pick.other')}</Sub>}
      {other.map(row)}
      {unavailable.length > 0 && <Sub>{t('device.pick.unavailable')}</Sub>}
      {unavailable.map(row)}
    </div>
  )
}

function Sub({ children }: { children: string }) {
  return <div style={{ padding: '8px 2px 2px', fontSize: 11.5, color: 'var(--muted)' }}>{children}</div>
}

function DeviceRow({ device: d, onPick }: { device: EmulatorDeviceSummary; onPick(): void }) {
  const { t } = useI18n()
  const blocked = d.unavailable !== undefined
  const detail = blocked
    ? d.unavailable || t('device.pick.unavailableWhy')
    : [d.os, d.physical && t('device.physical')].filter(Boolean).join(' · ')
  return (
    <button
      className="row"
      onClick={onPick}
      disabled={blocked}
      style={{
        minHeight: detail ? 46 : 38,
        padding: '5px 10px',
        borderRadius: 8,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        fontSize: 13,
        color: 'var(--text)',
        ...(blocked ? { opacity: 0.55, cursor: 'default' } : {}),
      }}
    >
      <PhoneIcon size={15} style={{ color: 'var(--text4)', flex: 'none' }} />
      <span style={{ flex: 1, minWidth: 0, textAlign: 'left', display: 'grid', gap: 1 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</span>
        {detail && <span style={{ fontSize: 11.5, color: 'var(--muted)', overflowWrap: 'anywhere' }}>{detail}</span>}
      </span>
      {!blocked && (
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--muted)' }}>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: d.state === 'shutdown' ? 'var(--line3)' : 'var(--accent)',
            }}
          />
          {t(`device.state.${d.state}`)}
        </span>
      )}
    </button>
  )
}

/** Devices whose name or OS contains every space-separated word. */
export function searchDevices(devices: EmulatorDeviceSummary[], query: string): EmulatorDeviceSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return devices.filter((d) => words.every((w) => `${d.name} ${d.os ?? ''}`.toLowerCase().includes(w)))
}

/** Running or previously used devices come first, ones that cannot be opened last. Used devices are in most recent order. */
export function groupDevices(devices: EmulatorDeviceSummary[]) {
  const open = devices.filter((d) => d.unavailable === undefined)
  const inUse = (d: EmulatorDeviceSummary) => d.state !== 'shutdown' || d.lastUsedAt !== undefined
  const rank = (d: EmulatorDeviceSummary) => (d.state === 'shutdown' ? 1 : 0)
  return {
    used: open
      .filter(inUse)
      .sort((a, b) => rank(a) - rank(b) || (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? '')),
    other: open.filter((d) => !inUse(d)),
    unavailable: devices.filter((d) => d.unavailable !== undefined),
  }
}
