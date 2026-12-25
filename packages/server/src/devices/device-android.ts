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
/** Android 부팅 완료(`sys.boot_completed`=1)를 기다리는 한도와 간격(ms). orca ANDROID_AVD_BOOT_TIMEOUT_MS와 같은 한도. */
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
/** 이름 있는 키의 KeyboardEvent.key. */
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
    // 꺼진 AVD는 orca에 한 번 켜 달라고 한다(orca가 부팅 완료까지 기다려 답한다).
    // orca가 실패로 답했을 때만 그 기기에서 켜도록 안내한다. 시간 초과·연결 오류는 거절이 아니다.
    try {
      serial = (await opts.deps.emulator.attach(conn, { device: s.orcaId, backend: 'android' })).serial ?? undefined
    } catch (e) {
      if (e instanceof OrcaRpcError) {
        opts.log(`Android 켜기 거절: ${errorKind(e)}`)
        throw new DeviceError('android_boot_refused')
      }
      throw e
    }
    keep(serial, () => undefined)
    if (!serial) throw new DeviceError('android_boot_refused')
  }
  // 부팅 중인 기기(다른 곳에서 켜는 중이거나 다시 열기)에 scrcpy를 띄우면 곧바로 끝난다. 부팅 완료를 기다린다.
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

/** `sys.boot_completed`가 1이 될 때까지 1초마다 본다. 상태는 그대로(starting·reconnecting) 둔다. */
async function waitBooted(s: Session, gen: number, adb: DeviceAdb, serial: string): Promise<void> {
  const stale = () => s.closed || s.gen !== gen
  const deadline = Date.now() + ANDROID_BOOT_WAIT_MS
  for (;;) {
    const out = await adb.shell(serial, 'getprop sys.boot_completed').catch((e: unknown) => {
      // adb 서버가 꺼졌으면 기다려도 소용없다. 그 밖의 오류(부팅 중 잠깐 offline 등)는 다음에 다시 본다.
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
      // orca android-input-commands와 같은 두 명령(자동 회전 끄기 → user_rotation).
      s.rotation = (s.rotation + 1) % 4
      await a.adb.shell(a.serial, 'settings put system accelerometer_rotation 0')
      await a.adb.shell(a.serial, `settings put system user_rotation ${s.rotation}`)
      return
  }
}

/** orca 기기 id(AVD 이름 또는 adb serial)에 맞는 켜진 에뮬레이터 serial. */
export async function findSerial(adb: DeviceAdb, orcaId: string): Promise<string | undefined> {
  const booted = (await adb.devices()).filter((d) => d.state === 'device')
  if (booted.some((d) => d.serial === orcaId)) return orcaId
  for (const d of booted) if ((await adb.avdName(d.serial).catch(() => '')) === orcaId) return d.serial
  return undefined
}

/** 에뮬레이터인지. 모르면 아니라고 본다(실제 휴대폰을 끄지 않게). */
export async function isEmulator(adb: DeviceAdb, serial: string): Promise<boolean> {
  if (/^emulator-\d+$/.test(serial)) return true
  // 네트워크로 붙은 에뮬레이터는 serial로 알 수 없다.
  const out = await adb.shell(serial, 'getprop ro.boot.qemu; getprop ro.kernel.qemu').catch(() => '')
  return out.split(/\s+/).includes('1')
}
