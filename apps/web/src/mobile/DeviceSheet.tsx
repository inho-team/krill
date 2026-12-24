import type { DeviceListResponse, EmulatorDeviceSummary } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { PhoneIcon } from '../theme/icons.js'
import { Group, Sheet, SheetItem } from './NewTabSheet.js'

type Loaded = { list?: DeviceListResponse; error?: string }

/**
 * 폰 기기 고르기 시트. 지금 고른 워크트리가 있는 컴퓨터(host)의 시뮬레이터·에뮬레이터만 보인다.
 * 고르면 기기 탭을 열고 닫힌다(화면 세션은 칸이 연다).
 */
export function DeviceSheet({
  store,
  hostId,
  onClose,
  onOpened,
}: {
  store: PitterStore
  hostId: string
  onClose(): void
  onOpened?(): void
}) {
  const { t } = useI18n()
  const [loaded, setLoaded] = useState<Loaded>()
  useEffect(() => {
    let live = true
    store.client.devices.list(hostId).then(
      (list) => live && setLoaded({ list }),
      (e: unknown) => live && setLoaded({ error: e instanceof Error ? e.message : String(e) }),
    )
    return () => {
      live = false
    }
  }, [store, hostId])

  const pick = (d: EmulatorDeviceSummary) => {
    void store.openDevice(hostId, d)
    onOpened?.()
    onClose()
  }
  const section = (label: string, platform: 'ios' | 'android') => {
    const list = loaded?.list
    if (!list) return null
    const availability = list[platform]
    const devices = list.devices.filter((d) => d.platform === platform)
    if (!availability.available && !availability.message && devices.length === 0) return null
    return (
      <div role="group" aria-label={label}>
        <Group label={label} />
        {!availability.available && availability.message && <Note>{availability.message}</Note>}
        {availability.available && devices.length === 0 && <Note>{t('device.pick.empty')}</Note>}
        {devices.map((d) => (
          <SheetItem
            key={d.id}
            icon={<PhoneIcon size={17} />}
            label={d.name}
            hint={t(d.state === 'booted' ? 'device.state.booted' : 'device.state.shutdown')}
            onClick={() => pick(d)}
          />
        ))}
      </div>
    )
  }

  return (
    <Sheet title={t('device.pick.title')} onClose={onClose}>
      {!loaded && <Note>{t('device.pick.loading')}</Note>}
      {loaded?.error && <Note>{loaded.error}</Note>}
      {section(t('device.ios'), 'ios')}
      {section(t('device.android'), 'android')}
    </Sheet>
  )
}

function Note({ children }: { children: string }) {
  return (
    <div style={{ padding: '4px 8px 8px', fontSize: 13, color: 'var(--muted)', wordBreak: 'keep-all' }}>{children}</div>
  )
}
