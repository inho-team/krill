import { useDeviceOpening, eligible } from '../device/opening.js'
import type { PitterStore } from '../api/store.js'
import { useI18n, serverText } from '../i18n/index.js'
import { PhoneIcon } from '../theme/icons.js'
import { Group, Sheet, SheetItem } from './NewTabSheet.js'

/**
 * The phone's device picker sheet. Shows only the simulators and emulators of the computer (host) with the selected worktree.
 * Choosing one opens a device tab and closes this (the pane opens the screen session).
 */
export function DeviceSheet({
  store,
  hostId,
  onClose,
  manual = false,
  onOpened,
}: {
  store: PitterStore
  hostId: string
  onClose(): void
  manual?: boolean
  onOpened?(): void
}) {
  const { t } = useI18n()
  const { loaded, pick } = useDeviceOpening(store, hostId, manual, () => {
    onOpened?.()
    onClose()
  })
  const section = (label: string, platform: 'ios' | 'android') => {
    const list = loaded?.list
    if (!list) return null
    const availability = list[platform]
    const devices = list.devices.filter((d) => d.platform === platform)
    if (!availability.available && !availability.message && devices.length === 0) return null
    return (
      <div role="group" aria-label={label}>
        <Group label={label} />
        {!availability.available && availability.message && <Note>{serverText(availability.message)}</Note>}
        {availability.available && devices.length === 0 && <Note>{t('device.pick.empty')}</Note>}
        {devices.map((d) => (
          <SheetItem
            key={d.id}
            icon={<PhoneIcon size={17} />}
            label={d.name}
            hint={t(d.state === 'booted' ? 'device.state.booted' : 'device.state.shutdown')}
            onClick={eligible(list, d) ? () => pick(d) : undefined}
          />
        ))}
      </div>
    )
  }

  return (
    <Sheet title={t('device.pick.title')} onClose={onClose}>
      {!loaded && <Note>{t('device.pick.loading')}</Note>}
      {loaded?.missing && <Note>{t('settings.emulatorMissing')}</Note>}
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
