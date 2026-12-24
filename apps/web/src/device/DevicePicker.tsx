import type { DeviceListResponse, EmulatorDeviceSummary } from '@pitter/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame, ghostBtn } from '../team/DialogFrame.js'
import { PhoneIcon } from '../theme/icons.js'

/** 에뮬레이터를 만들고 켜는 공식 도구. Pitter가 직접 설치하지는 않는다. */
const STUDIO_URL = 'https://developer.android.com/studio'

type Loaded = { hostId: string; list?: DeviceListResponse; error?: string }

/**
 * 기기 고르기(+ 메뉴 → New simulator). Pitter를 켠 컴퓨터의 시뮬레이터·에뮬레이터만
 * 플랫폼별로 켜짐/꺼짐과 함께 보인다. 고르면 기기 탭을 열고 닫힌다.
 */
export function DevicePicker({ store, onClose }: { store: PitterStore; onClose(): void }) {
  const { t } = useI18n()
  const hostId = usePitter(store, (s) => s.hosts.find((h) => h.isLocal && h.state === 'connected')?.id)
  const [result, setLoaded] = useState<Loaded>()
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
            <Group
              label={t('device.ios')}
              availability={loaded.list.ios}
              devices={loaded.list.devices.filter((d) => d.platform === 'ios')}
              onPick={pick}
            />
            <Group
              label={t('device.android')}
              availability={loaded.list.android}
              devices={loaded.list.devices.filter((d) => d.platform === 'android')}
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
  onPick(d: EmulatorDeviceSummary): void
  /** 쓸 수 없을 때 orca의 까닭 대신 보일 안내. */
  missing?: ReactNode
}) {
  const { t } = useI18n()
  // 쓸 수 없는 플랫폼이라도 orca가 알려 준 까닭은 보인다(예: Xcode 없음).
  if (!p.availability.available && !p.availability.message && !p.missing && p.devices.length === 0) return null
  return (
    <div role="group" aria-label={p.label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div className="lbl" style={{ padding: '0 2px 2px' }}>
        {p.label}
      </div>
      {!p.availability.available && (p.missing ?? (p.availability.message && <Muted>{p.availability.message}</Muted>))}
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
