import type { DeviceListResponse, EmulatorDeviceSummary } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { usePitter, type PitterState, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame, ghostBtn, input } from '../team/DialogFrame.js'
import { PhoneIcon } from '../theme/icons.js'

/** 기본 컴퓨터: 활성 탭의 기기 → 고른 워크트리의 기기 → 첫 연결된 기기. */
export function defaultDeviceHost(state: PitterState): string | undefined {
  const tab = state.tabs.find((t) => t.id === state.activeTabId)
  const connected = (id: string | undefined) =>
    id && state.hosts.some((h) => h.id === id && h.state === 'connected') ? id : undefined
  // 브라우저·공간 탭은 기기에 묶이지 않는다.
  const tabHost = !tab
    ? undefined
    : tab.kind === 'terminal'
      ? tab.panes[0]?.hostId
      : tab.kind === 'browser' || tab.kind === 'space'
        ? undefined
        : tab.hostId
  return (
    connected(tabHost) ??
    connected(state.selectedWorktree?.hostId) ??
    state.hosts.find((h) => h.state === 'connected')?.id
  )
}

type Loaded = { hostId: string; list?: DeviceListResponse; error?: string }

/**
 * 기기 고르기(+ 메뉴 → New simulator). 컴퓨터를 고르고, 그 orca의 시뮬레이터·에뮬레이터를
 * 플랫폼별로 켜짐/꺼짐과 함께 보인다. 고르면 기기 탭을 열고 닫힌다.
 */
export function DevicePicker({ store, onClose }: { store: PitterStore; onClose(): void }) {
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const connected = hosts.filter((h) => h.state === 'connected')
  const [hostId, setHostId] = useState(() => defaultDeviceHost(store.get()))
  const [loaded, setLoaded] = useState<Loaded>()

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

  const current = loaded?.hostId === hostId ? loaded : undefined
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
        {connected.length === 0 ? (
          <Muted>{t('device.pick.noHosts')}</Muted>
        ) : (
          <select
            aria-label={t('device.pick.host')}
            value={hostId ?? ''}
            onChange={(e) => setHostId(e.target.value)}
            style={input}
          >
            {connected.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        )}
        {hostId && !current && <Muted>{t('device.pick.loading')}</Muted>}
        {current?.error && <Muted>{current.error}</Muted>}
        {current?.list && (
          <>
            <Group
              label={t('device.ios')}
              availability={current.list.ios}
              devices={current.list.devices.filter((d) => d.platform === 'ios')}
              onPick={pick}
            />
            <Group
              label={t('device.android')}
              availability={current.list.android}
              devices={current.list.devices.filter((d) => d.platform === 'android')}
              onPick={pick}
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

function Group(p: {
  label: string
  availability: DeviceListResponse['ios']
  devices: EmulatorDeviceSummary[]
  onPick(d: EmulatorDeviceSummary): void
}) {
  const { t } = useI18n()
  // 쓸 수 없는 플랫폼이라도 orca가 알려 준 까닭은 보인다(예: Xcode 없음).
  if (!p.availability.available && !p.availability.message && p.devices.length === 0) return null
  return (
    <div role="group" aria-label={p.label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div className="lbl" style={{ padding: '0 2px 2px' }}>
        {p.label}
      </div>
      {!p.availability.available && p.availability.message && <Muted>{p.availability.message}</Muted>}
      {p.availability.available && p.devices.length === 0 && <Muted>{t('device.pick.empty')}</Muted>}
      {p.devices.map((d) => {
        const on = d.state === 'booted'
        return (
          <button
            key={d.id}
            className="row"
            onClick={() => p.onPick(d)}
            style={{
              height: 38,
              padding: '0 10px',
              borderRadius: 8,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: 13,
              color: 'var(--text)',
            }}
          >
            <PhoneIcon size={15} style={{ color: 'var(--text4)' }} />
            <span
              style={{
                flex: 1,
                minWidth: 0,
                textAlign: 'left',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {d.name}
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--muted)' }}>
              <span
                style={{ width: 7, height: 7, borderRadius: '50%', background: on ? 'var(--accent)' : 'var(--line3)' }}
              />
              {t(on ? 'device.state.booted' : 'device.state.shutdown')}
            </span>
          </button>
        )
      })}
    </div>
  )
}
