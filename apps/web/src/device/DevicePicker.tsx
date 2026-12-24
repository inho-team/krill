import type { DeviceListResponse, EmulatorDeviceSummary } from '@pitter/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame, ghostBtn, input } from '../team/DialogFrame.js'
import { PhoneIcon } from '../theme/icons.js'

/** 에뮬레이터를 만들고 켜는 공식 도구. Pitter가 직접 설치하지는 않는다. */
const STUDIO_URL = 'https://developer.android.com/studio'

/** 기기가 이보다 많을 때만 검색 칸을 보인다. */
const SEARCH_FROM = 6

type Loaded = { hostId: string; list?: DeviceListResponse; error?: string }

/**
 * 기기 고르기(+ 메뉴 → New simulator). Pitter를 켠 컴퓨터의 시뮬레이터·에뮬레이터만
 * 플랫폼별로 켜짐/꺼짐과 함께 보인다. 고르면 기기 탭을 열고 닫힌다.
 */
export function DevicePicker({ store, onClose }: { store: PitterStore; onClose(): void }) {
  const { t } = useI18n()
  const hostId = usePitter(store, (s) => s.hosts.find((h) => h.isLocal && h.state === 'connected')?.id)
  const [result, setLoaded] = useState<Loaded>()
  const [query, setQuery] = useState('')
  const loaded = result?.hostId === hostId ? result : undefined

  useEffect(() => {
    if (!hostId) return
    let live = true
    store.client.devices.list(hostId).then(
      (list) => live && setLoaded({ hostId, list }),
      (e: unknown) => live && setLoaded({ hostId, error: e instanceof Error ? e.message : String(e) }),
    )
    return () => {
      live = false
    }
  }, [store, hostId])

  const pick = (d: EmulatorDeviceSummary) => {
    if (!hostId) return
    void store.openDevice(hostId, d)
    onClose()
  }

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
  /** 쓸 수 없을 때 orca의 까닭 대신 보일 안내. */
  missing?: ReactNode
}) {
  const { t } = useI18n()
  // 쓸 수 없는 플랫폼이라도 orca가 알려 준 까닭은 보인다(예: Xcode 없음).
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
      {/* 묶음이 하나뿐이면 이름을 붙이지 않는다. */}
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

/** 띄어 쓴 낱말이 이름이나 OS에 모두 있는 기기. */
export function searchDevices(devices: EmulatorDeviceSummary[], query: string): EmulatorDeviceSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return devices.filter((d) => words.every((w) => `${d.name} ${d.os ?? ''}`.toLowerCase().includes(w)))
}

/** 켜져 있거나 쓴 적 있는 기기를 앞에, 열 수 없는 기기를 끝에 둔다. 쓴 기기는 최근 순이다. */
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
