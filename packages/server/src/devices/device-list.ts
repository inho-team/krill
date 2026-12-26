import type { OrcaConnection, OrcaEmuDevice } from '@pitter/orca-client'
import type { DeviceListResponse, EmulatorDeviceSummary } from '@pitter/protocol'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { DeviceTunnels } from './device-tunnels.js'

/** The host's iOS simulators and Android emulators. Merges running emulators (adb) into orca's list. */
export async function listDevices(
  hostId: string,
  conn: OrcaConnection,
  deps: Pick<OrcaDeps, 'emulator'>,
  tunnels: Pick<DeviceTunnels, 'withAdb'>,
): Promise<DeviceListResponse> {
  const [avail, orcaDevices] = await Promise.all([deps.emulator.availability(conn), deps.emulator.listDevices(conn)])
  const mac = avail.platform === 'darwin'
  const state = (s: string): EmulatorDeviceSummary['state'] => {
    const v = s.toLowerCase()
    return v === 'booted' || v === 'booting' ? v : 'shutdown'
  }
  const more = (d: OrcaEmuDevice): Partial<EmulatorDeviceSummary> => ({
    ...(d.os ? { os: d.os } : {}),
    ...(d.physical ? { physical: true } : {}),
    ...(d.avd ? { avd: true } : {}),
    ...(d.lastUsedAt ? { lastUsedAt: d.lastUsedAt } : {}),
    ...(d.unavailable !== undefined ? { unavailable: d.unavailable } : {}),
  })
  const devices: EmulatorDeviceSummary[] = []
  if (mac)
    for (const d of orcaDevices.filter((d) => d.backend === 'ios'))
      devices.push({
        hostId,
        id: `ios:${d.id}`,
        platform: 'ios',
        name: d.name,
        state: state(d.state),
        ...more(d),
      })
  const androids = orcaDevices
    .filter((d) => d.backend === 'android')
    .map((d): EmulatorDeviceSummary => ({
      hostId,
      id: `android:${d.id}`,
      platform: 'android',
      name: d.name,
      state: state(d.state),
      ...more(d),
    }))
  if (avail.android.sdkFound) {
    // Running emulators are found with adb over the tunnel and matched by AVD name. Without adb, only orca's state is used.
    const booted = await tunnels
      .withAdb(hostId, async (adb) => {
        const out: { serial: string; avd: string }[] = []
        for (const d of await adb.devices()) {
          if (d.state !== 'device') continue
          out.push({ serial: d.serial, avd: await adb.avdName(d.serial).catch(() => '') })
        }
        return out
      })
      .catch(() => [])
    for (const b of booted) {
      const known = androids.find((a) => a.id === `android:${b.avd}` || a.id === `android:${b.serial}`)
      if (known) {
        known.state = 'booted'
        if (b.avd && known.id === `android:${b.serial}`) known.name = b.avd
      } else
        androids.push({
          hostId,
          id: `android:${b.serial}`,
          platform: 'android',
          name: b.avd || b.serial,
          state: 'booted',
        })
    }
  }
  devices.push(...androids)
  return {
    devices,
    // iOS exists only on a Mac. On other systems, leave out the text too (on Windows orca's full text is Android SDK guidance).
    ios: { available: mac && avail.iosReady, ...(mac && avail.message ? { message: avail.message } : {}) },
    android: {
      available: avail.android.sdkFound,
      ...(avail.android.message ? { message: avail.android.message } : {}),
    },
  }
}
