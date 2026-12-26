import { OrcaRpcError, TunnelOpenError } from '@pitter/orca-client'
import type { DeviceInput } from '@pitter/protocol'
import type { DeviceAdb } from '../orca/orca-deps.js'
import { adbError, DeviceError, errorKind } from './device-errors.js'
import { pushH264 } from './device-frames.js'
import { setState, Stale, type DeviceStart, type Session } from './device-session.js'
import { ADB_PORT } from './device-tunnels.js'

const PHONE_MAX_SIZE = 1024
const DESKTOP_MAX_SIZE = 1600
const SCRCPY_BIT_RATE = 4_000_000
/** Limit and interval (ms) for waiting until Android has booted (`sys.boot_completed`=1). Same limit as orca's ANDROID_AVD_BOOT_TIMEOUT_MS. */
export const ANDROID_BOOT_WAIT_MS = 180_000
const ANDROID_BOOT_POLL_MS = 1_000

/** Android keycode(android.view.KeyEvent). */
const ANDROID_KEYCODE: Record<Extract<DeviceInput, { type: 'key' }>['key'], number> = {
  enter: 66,
  backspace: 67,
  escape: 111,
  tab: 61,
  arrowUp: 19,
  arrowDown: 20,
  arrowLeft: 21,
  arrowRight: 22,
  delete: 112,
  home: 122,
  end: 123,
  pageUp: 92,
  pageDown: 93,
}
/** KeyboardEvent.key of named keys. */
const ANDROID_KEY_NAME: Record<Extract<DeviceInput, { type: 'key' }>['key'], string> = {
  enter: 'Enter',
  backspace: 'Backspace',
  escape: 'Escape',
  tab: 'Tab',
  arrowUp: 'ArrowUp',
  arrowDown: 'ArrowDown',
  arrowLeft: 'ArrowLeft',
  arrowRight: 'ArrowRight',
  delete: 'Delete',
  home: 'Home',
  end: 'End',
  pageUp: 'PageUp',
  pageDown: 'PageDown',
}
const ANDROID_BUTTON: Record<Extract<DeviceInput, { type: 'button' }>['name'], number> = {
  back: 4,
  home: 3,
  lock: 26,
  recents: 187,
  volumeUp: 24,
  volumeDown: 25,
}

export async function startAndroid({ s, gen, conn, tunnel, keep, opts, lost }: DeviceStart): Promise<void> {
  const adb = opts.deps.adb(() => tunnel.open(ADB_PORT))
  let serial = await findSerial(adb, s.orcaId).catch((e: unknown) => {
    throw adbError(e)
  })
  keep(serial, () => undefined)
  if (!serial) {
    // Ask orca once to start an AVD that is off (orca waits for the boot to complete before answering).
    // Only when orca answers with a failure, tell the user to start it on that device. Timeouts and connection errors are not refusals.
    try {
      serial = (await opts.deps.emulator.attach(conn, { device: s.orcaId, backend: 'android' })).serial ?? undefined
    } catch (e) {
      if (e instanceof OrcaRpcError) {
        opts.log(`Android start refused: ${errorKind(e)}`)
        throw new DeviceError('android_boot_refused')
      }
      throw e
    }
    keep(serial, () => undefined)
    if (!serial) throw new DeviceError('android_boot_refused')
  }
  // Starting scrcpy on a device that is still booting (being started elsewhere, or reopened) ends right away. Wait for the boot to complete.
  await waitBooted(s, gen, adb, serial)
  const sc = keep(
    await opts.deps.startScrcpy(adb, serial, {
      maxSize: s.phone ? PHONE_MAX_SIZE : DESKTOP_MAX_SIZE,
      bitRate: SCRCPY_BIT_RATE,
      ...(opts.scrcpyJarPath ? { jarPath: opts.scrcpyJarPath } : {}),
    }),
    (x) => x.close(),
  )
  sc.onPacket((p) => {
    if (s.closed || gen !== s.gen) return
    if (sc.width !== s.state.width || sc.height !== s.state.height)
      setState(s, { state: 'live', width: sc.width, height: sc.height })
    pushH264(s, p.kind, sc, p.ptsMs, p.data)
  })
  sc.onEnd(() => lost())
  sc.onCopied((text) => {
    if (s.closed || gen !== s.gen) return
    for (const q of s.viewers) q.v.copied?.(text)
  })
  s.physical = !(await isEmulator(adb, serial))
  if (s.closed || gen !== s.gen) throw new Stale()
  s.android = { serial, adb, scrcpy: sc }
  setState(s, { state: 'live', width: sc.width, height: sc.height })
}

/** Checks every second until `sys.boot_completed` is 1. The state stays as is (starting or reconnecting). */
async function waitBooted(s: Session, gen: number, adb: DeviceAdb, serial: string): Promise<void> {
  const stale = () => s.closed || s.gen !== gen
  const deadline = Date.now() + ANDROID_BOOT_WAIT_MS
  for (;;) {
    const out = await adb.shell(serial, 'getprop sys.boot_completed').catch((e: unknown) => {
      // If the adb server is off, waiting is useless. For other errors (such as briefly offline during boot), look again next time.
      if (e instanceof TunnelOpenError && e.code === 'destination_error') throw adbError(e)
      return ''
    })
    if (stale()) throw new Stale()
    if (out.trim() === '1') return
    if (Date.now() + ANDROID_BOOT_POLL_MS > deadline) throw new DeviceError('boot_timeout')
    await new Promise<void>((r) => setTimeout(r, ANDROID_BOOT_POLL_MS).unref?.())
    if (stale()) throw new Stale()
  }
}

export async function androidInput(s: Session, a: NonNullable<Session['android']>, m: DeviceInput): Promise<void> {
  switch (m.type) {
    case 'touch':
      return a.scrcpy.touch(m.phase === 'begin' ? 'down' : m.phase === 'end' ? 'up' : 'move', m.x, m.y)
    case 'key':
      return a.scrcpy.key(
        ANDROID_KEYCODE[m.key],
        m.shift,
        m.code ? { code: m.code, key: ANDROID_KEY_NAME[m.key] } : undefined,
      )
    case 'text':
      if (m.code && !m.paste) return await a.scrcpy.typed(m.text, m.code, m.shift === true)
      return await a.scrcpy.text(m.text, m.paste)
    case 'button':
      return a.scrcpy.key(ANDROID_BUTTON[m.name])
    case 'rotate':
      // The same two commands as orca android-input-commands (turn off auto-rotate → user_rotation).
      s.rotation = (s.rotation + 1) % 4
      await a.adb.shell(a.serial, 'settings put system accelerometer_rotation 0')
      await a.adb.shell(a.serial, `settings put system user_rotation ${s.rotation}`)
      return
  }
}

/** The serial of the running emulator that matches an orca device id (AVD name or adb serial). */
export async function findSerial(adb: DeviceAdb, orcaId: string): Promise<string | undefined> {
  const booted = (await adb.devices()).filter((d) => d.state === 'device')
  if (booted.some((d) => d.serial === orcaId)) return orcaId
  for (const d of booted) if ((await adb.avdName(d.serial).catch(() => '')) === orcaId) return d.serial
  return undefined
}

/** Whether it is an emulator. If unknown, assume it is not (so a real phone is not turned off). */
export async function isEmulator(adb: DeviceAdb, serial: string): Promise<boolean> {
  if (/^emulator-\d+$/.test(serial)) return true
  // An emulator attached over the network cannot be recognized by its serial.
  const out = await adb.shell(serial, 'getprop ro.boot.qemu; getprop ro.kernel.qemu').catch(() => '')
  return out.split(/\s+/).includes('1')
}
