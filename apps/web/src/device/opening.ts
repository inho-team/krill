import type { DeviceListResponse, EmulatorDeviceSummary, EmulatorPreferences, EmulatorTarget } from '@pitter/protocol'
import { useEffect, useEffectEvent, useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'

// Android emulator run numbers are reused, so the AVD name takes priority.
export function identity(d: EmulatorDeviceSummary): EmulatorTarget | null {
  const temporary = d.platform === 'android' && /^android:emulator-\d+$/.test(d.id)
  const avd = d.platform === 'android' && (!!d.avd || temporary)
  if (temporary && (!d.name || d.id === 'android:' + d.name)) return null
  return { platform: d.platform, id: d.id, name: d.name, avd }
}
function matches(a: EmulatorTarget, b: EmulatorTarget) {
  if (a.platform !== b.platform) return false
  if (!a.avd && !b.avd) return a.id === b.id
  const avdKey = (d: EmulatorTarget) => (d.avd ? d.name : d.id.slice('android:'.length))
  return avdKey(a) === avdKey(b)
}
export function eligible(list: DeviceListResponse, d: EmulatorDeviceSummary) {
  return list[d.platform].available && d.unavailable === undefined
}
export function findTarget(list: DeviceListResponse, hostId: string, target?: EmulatorTarget | null) {
  if (!target) return
  const candidates = list.devices.filter((d) => {
    const key = identity(d)
    return d.hostId === hostId && key && matches(target, key)
  })
  return candidates.length === 1 ? candidates[0] : undefined
}
export function preferred(p: EmulatorPreferences) {
  if (p.enabled === false || p.mode === 'ask') return
  return p.mode === 'specific' ? p.fixed : p.recent?.[0]
}
export function remember(p: EmulatorPreferences, d: EmulatorDeviceSummary) {
  const target = identity(d)
  if (!target) return
  return [
    { ...target, lastUsedAt: new Date().toISOString() },
    ...(p.recent ?? []).filter((row) => !matches(row, target)),
  ].slice(0, 20)
}

type Loaded = { hostId: string; list?: DeviceListResponse; error?: string; missing?: boolean }
export function useDeviceOpening(store: PitterStore, hostId: string | undefined, manual: boolean, finish: () => void) {
  const { settings, patch } = usePitterSettings()
  const profile = hostId ? (settings.emulatorByHost[hostId] ?? {}) : {}
  const enabled = profile.enabled !== false
  const [result, show] = useState<Loaded>()
  const pick = (d: EmulatorDeviceSummary) => {
    if (!hostId || d.hostId !== hostId || d.unavailable !== undefined || !enabled) return
    const recent = remember(profile, d)
    if (recent) void patch({ emulatorByHost: { [hostId]: { recent } } })
    void store.openDevice(hostId, d)
    finish()
  }
  const resolve = useEffectEvent((id: string, list: DeviceListResponse) => {
    if (id !== hostId || !enabled) return
    const target = manual ? undefined : preferred(profile)
    const match = findTarget(list, id, target)
    if (match && eligible(list, match)) pick(match)
    else show({ hostId: id, list, missing: !!target })
  })
  useEffect(() => {
    if (!hostId || !enabled) return
    let live = true
    store.client.devices.list(hostId).then(
      (list) => {
        if (live) resolve(hostId, list)
      },
      (e: unknown) => {
        if (live) show({ hostId, error: e instanceof Error ? e.message : String(e) })
      },
    )
    return () => {
      live = false
    }
  }, [store, hostId, enabled, manual])
  return { loaded: result?.hostId === hostId ? result : undefined, pick }
}
