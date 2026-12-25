import type { OrcaConnection } from '@pitter/orca-client'
import type { DeviceListResponse, EmulatorDeviceSummary } from '@pitter/protocol'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { DeviceTunnels } from './device-tunnels.js'

/** 호스트의 iOS 시뮬레이터와 Android 에뮬레이터. orca 목록에 켜진 에뮬레이터(adb)를 합친다. */
export async function listDevices(
  hostId: string,
  conn: OrcaConnection,
  deps: Pick<OrcaDeps, 'emulator'>,
  tunnels: Pick<DeviceTunnels, 'withAdb'>,
): Promise<DeviceListResponse> {
  const [avail, orcaDevices] = await Promise.all([deps.emulator.availability(conn), deps.emulator.listDevices(conn)])
  const mac = avail.platform === 'darwin'
  const state = (s: string): EmulatorDeviceSummary['state'] => (s.toLowerCase() === 'booted' ? 'booted' : 'shutdown')
  const devices: EmulatorDeviceSummary[] = []
  if (mac)
    for (const d of orcaDevices.filter((d) => d.backend === 'ios'))
      devices.push({
        ...(d.detail?.includes('SimRuntime.') ? { runtime: d.detail } : {}),
        ...(d.isAvailable === false ? { unavailable: true } : {}),
        hostId,
        id: `ios:${d.id}`,
        platform: 'ios',
        name: d.name,
        state: state(d.state),
      })
  const androids = orcaDevices
    .filter((d) => d.backend === 'android')
    .map((d): EmulatorDeviceSummary => ({
      hostId,
      id: `android:${d.id}`,
      ...(d.isAvailable === false ? { unavailable: true } : {}),
      platform: 'android',
      ...(d.detail === 'avd' || d.detail === 'emulator' ? { avd: true } : {}),
      name: d.name,
      state: state(d.state),
    }))
  if (avail.android.sdkFound) {
    // 켜진 에뮬레이터는 터널 adb로 찾아 AVD 이름으로 맞춘다. adb가 없으면 orca 상태만 쓴다.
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
      if (known) known.state = 'booted'
      else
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
    // iOS는 맥에서만 있다. 맥이 아니면 문구도 싣지 않는다(orca의 전체 문구는 Windows에서 Android SDK 안내다).
    ios: { available: mac && avail.iosReady, ...(mac && avail.message ? { message: avail.message } : {}) },
    android: {
      available: avail.android.sdkFound,
      ...(avail.android.message ? { message: avail.android.message } : {}),
    },
  }
}
