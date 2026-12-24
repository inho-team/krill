import { randomUUID } from 'node:crypto'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import {
  AdbError,
  EMULATOR_INPUT_BLOCKED,
  isUSKeyboardText,
  OrcaRpcError,
  serveSimVideoPath,
  serveSimVideoReader,
  TunnelOpenError,
  UnexpectedOrcaResponse,
  type OrcaConnection,
  type OrcaEmuDevice,
  type OrcaEmuOrientation,
  type OrcaTunnel,
  type ScrcpySession,
  type ServeSimVideoPacket,
} from '@pitter/orca-client'
import {
  encodeDeviceFrame,
  type DeviceFrameKind,
  type DeviceInput,
  type DeviceListResponse,
  type DeviceStatus,
  type EmulatorDeviceSummary,
} from '@pitter/protocol'
import WebSocket from 'ws'
import type { DeviceAdb, OrcaDeps } from './orca-deps.js'

/** 마지막 화면이 떠나고 세션을 닫기까지(ms). */
export const IDLE_CLOSE_MS = 60_000
/** 끊긴 뒤 다시 붙기를 시도하는 한도(ms). */
export const RECONNECT_LIMIT_MS = 30_000
/** ws.bufferedAmount가 이보다 크면 그 화면에는 보내지 않고 대기열만 갱신한다. */
export const VIEWER_BUFFER_LIMIT = 1024 * 1024
/** H.264 화면 대기열 한도. 넘으면 다음 키프레임까지 delta를 버린다. */
export const H264_QUEUE_LIMIT = 2 * 1024 * 1024
/** 막힌 화면의 대기열을 다시 보내 보는 간격(ms). ws에는 버퍼 비움 이벤트가 없다. */
const FLUSH_POLL_MS = 50
const RECONNECT_FIRST_MS = 500
const RECONNECT_MAX_STEP_MS = 5_000
const ADB_PORT = 5037
const PHONE_MAX_SIZE = 1024
const DESKTOP_MAX_SIZE = 1600
const SCRCPY_BIT_RATE = 4_000_000
/** MJPEG 파서가 경계를 못 찾을 때 쌓아 두는 한도. */
const MJPEG_BUFFER_LIMIT = 16 * 1024 * 1024
export const BOOT_MESSAGE = '그 기기의 orca에서 에뮬레이터를 켜 주세요'
/** iOS 화면 응답·입력 연결을 기다리는 한도(ms). */
export const IOS_START_TIMEOUT_MS = 10_000
/**
 * live iOS 세션에서 그림이 이만큼 오지 않으면 기기가 꺼졌는지 orca 목록으로 본다(ms).
 * 정지 화면도 serve-sim이 초당 ~4장을 보내므로 10초 공백은 이상하다. 켜져 있으면 영상만 다시 붙이고 기다린다.
 */
export const IOS_FRAME_WATCHDOG_MS = 10_000
/** 한 화면이 이 시간 안에 키프레임을 이만큼 넘게 다시 달라고 하면 H.264를 따라가지 못하는 것이다(orca와 같다). */
const RESYNC_WINDOW_MS = 10_000
const RESYNC_LIMIT = 3
/** 누를 때 Device Hub가 입력을 가로챘는지 다시 보는 간격(ms). */
export const INPUT_CHECK_MS = 5_000
/** Android 부팅 완료(`sys.boot_completed`=1)를 기다리는 한도와 간격(ms). orca ANDROID_AVD_BOOT_TIMEOUT_MS와 같은 한도. */
export const ANDROID_BOOT_WAIT_MS = 180_000
const ANDROID_BOOT_POLL_MS = 1_000

/**
 * 화면에 보내는 문구는 코드마다 고정한다. orca·adb 원문에는 serial·udid가 섞일 수 있어 화면·로그에 싣지 않는다.
 */
const CLIENT_MESSAGE: Record<string, string> = {
  adb_not_running: BOOT_MESSAGE,
  android_boot_refused: BOOT_MESSAGE,
  stream_unsupported: '이 기기 화면 형식은 지원하지 않습니다',
  stream_failed: '기기 화면 스트림을 받지 못했습니다',
  open_failed: '기기 화면을 열지 못했습니다',
  physical_device: '실제 휴대폰은 여기서 끌 수 없습니다. 휴대폰에서 꺼 주세요',
  boot_timeout: '에뮬레이터가 켜지기를 기다리다 시간이 지났습니다',
  input_failed: '입력을 보내지 못했습니다',
  bad_input: '알 수 없는 입력입니다',
}
export function clientMessage(code: string): string {
  return CLIENT_MESSAGE[code] ?? CLIENT_MESSAGE.open_failed!
}

/** serve-sim 입력 WebSocket 메시지 태그(orca emulator-pane과 같다). */
const SERVE_SIM_TOUCH_TAG = 0x03
const SERVE_SIM_KEYBOARD_TAG = 0x06
/** iOS 특수 키 → HID usage(orca shared/emulator/emulator-keyboard-frame.ts의 표). */
const IOS_KEY_USAGE: Record<Extract<DeviceInput, { type: 'key' }>['key'], number> = {
  enter: 40,
  escape: 41,
  backspace: 42,
  tab: 43,
  arrowRight: 79,
  arrowLeft: 80,
  arrowDown: 81,
  arrowUp: 82,
  home: 74,
  pageUp: 75,
  delete: 76,
  end: 77,
  pageDown: 78,
}
const IOS_SHIFT_USAGE = 225
const SERVE_SIM_BUTTON_TAG = 0x04
/** serve-sim이 화면의 방향을 알리는 메시지. */
const SERVE_SIM_CONFIG_TAG = 0x82
/** 소리 단추(HID Consumer 쪽). */
const IOS_VOLUME_USAGE = { volumeUp: 0xe9, volumeDown: 0xea }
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
/** 회전 버튼을 누를 때마다 시계 방향으로 돈다. Android user_rotation은 이 순서의 번호(0..3)다. */
const IOS_ORIENTATIONS: OrcaEmuOrientation[] = ['portrait', 'landscape_right', 'portrait_upside_down', 'landscape_left']

export type DeviceViewer = {
  status(s: DeviceStatus): void
  frame(b: Uint8Array): void
  /** 기기에서 복사한 글. */
  copied?(text: string): void
  bufferedAmount(): number
}

/** 화면에 상태 코드로 보여 줄 오류. */
export class DeviceError extends Error {
  constructor(readonly code: string) {
    super(clientMessage(code))
    this.name = 'DeviceError'
  }
}
export class DeviceSessionNotFound extends Error {
  constructor() {
    super('기기 화면 세션이 없다')
  }
}
/** 끄려는 Android 에뮬레이터가 켜져 있지 않다(adb에 없다). */
export class DeviceNotRunning extends Error {
  constructor() {
    super('켜진 에뮬레이터를 찾지 못했습니다')
    this.name = 'DeviceNotRunning'
  }
}
export class BadDeviceId extends Error {
  constructor() {
    super('기기 id 형식이 맞지 않다(ios:<id> 또는 android:<id>)')
  }
}

type Platform = 'ios' | 'android'

export function parseDeviceId(id: string): { platform: Platform; orcaId: string } {
  const m = /^(ios|android):(.+)$/.exec(id)
  if (!m) throw new BadDeviceId()
  return { platform: m[1] as Platform, orcaId: m[2]! }
}

type Frame = { kind: DeviceFrameKind; bytes: Uint8Array }

type ViewerQueue = {
  v: DeviceViewer
  queue: Frame[]
  /** H.264: 넘쳐서 다음 키프레임까지 delta를 버리는 중. */
  dropping: boolean
  /** H.264를 풀지 못해 JPEG를 받는 화면. */
  jpeg: boolean
  /** 키프레임을 다시 달라고 한 때(ms). */
  asks: number[]
  timer: ReturnType<typeof setTimeout> | undefined
}

/** 세션이 다음 시작 전에 정리할 자원. */
type Closer = () => void

/**
 * iOS 화면의 영상. H.264로 받고, 안 되면 JPEG로 받는다. JPEG만 그리는 화면이 있으면 둘 다 받는다.
 * h264·jpeg는 그 연결을 닫는 함수다(여는 중이거나 열려 있을 때만 있다).
 */
type IosVideo = {
  tunnel: OrcaTunnel
  port: number
  jpegPath: string
  /** 없으면 H.264를 쓰지 않는다. */
  h264Path: string | undefined
  h264: Closer | undefined
  jpeg: Closer | undefined
  /** 지금 H.264 연결에서 영상을 받았다. */
  moving: boolean
  /** 마지막 H.264 프레임의 시각. serve-sim은 시각을 주지 않는다. */
  ptsMs: number
}

type Session = {
  id: string
  hostId: string
  deviceId: string
  platform: Platform
  orcaId: string
  phone: boolean
  state: DeviceStatus
  viewers: Set<ViewerQueue>
  /** 시작 시도 세대. 정리할 때 올려서 늦게 끝난 시작·콜백을 버린다. */
  gen: number
  closers: Closer[]
  tunnel: OrcaTunnel | undefined
  ios: { udid: string; input: WebSocket | undefined } | undefined
  video: IosVideo | undefined
  android: { serial: string; adb: DeviceAdb; scrcpy: ScrcpySession } | undefined
  rotation: number
  closed: boolean
  idleTimer: ReturnType<typeof setTimeout> | undefined
  retryTimer: ReturnType<typeof setTimeout> | undefined
  limitTimer: ReturnType<typeof setTimeout> | undefined
  // 새 화면에 바로 줄 프레임
  lastJpeg: Frame | undefined
  /** 마지막 그림을 받은 시각(iOS 감시용). */
  lastFrameAt: number
  config: Frame | undefined
  /** 마지막 키프레임과 그 뒤 delta들. */
  gop: Frame[]
  /** gop가 한도를 넘어 delta가 빠졌다(새 화면은 다음 키프레임까지 기다린다). */
  gopBroken: boolean
  /** 입력을 못 보낸다고 이미 알린 상태(같은 상태에서는 한 번만 알린다). */
  inputWarned: DeviceStatus | undefined
  /** 마지막으로 본 화면 크기(iOS는 받은 그림에서). live로 바꿀 때 함께 알린다. */
  size: { width: number; height: number } | undefined
  /** iOS 입력 차례. 글자(orca RPC)는 느리고 키·터치(WS)는 빨라서, 앞 입력이 끝난 뒤에 다음 입력을 보낸다. */
  inputChain: Promise<void>
  /** 차례를 기다리는 iOS 글. 뒤이어 친 글을 여기에 이어 한 번에 보낸다. */
  typing: { text: string; done: Promise<void> } | undefined
  /** iOS 화면의 방향(serve-sim이 알린다). */
  orientation: OrcaEmuOrientation | undefined
  physical: boolean
  /** Device Hub가 입력을 가로챘는지와 그것을 마지막으로 본 때. */
  blocked: boolean
  blockedAt: number
  /** 누르고 있는 자리. 화면이 떠나면 손가락을 뗀다. */
  touching: Extract<DeviceInput, { type: 'touch' }> | undefined
}

type TunnelEntry = { promise: Promise<OrcaTunnel>; tunnel?: OrcaTunnel; users: Set<object>; closing: boolean }

/** 시작이 도중에 버려졌을 때(정리·닫기가 먼저 왔다). 상태를 바꾸지 않는다. */
class Stale extends Error {}

export type DeviceServiceOptions = {
  deps: Pick<OrcaDeps, 'openTunnel' | 'emulator' | 'adb' | 'startScrcpy'>
  connection: (hostId: string) => OrcaConnection
  log: (line: string) => void
  /** scrcpy-server jar 경로. 묶은 데스크톱 앱이 자원 폴더 경로를 넘긴다. 없으면 orca-client 기본(vendor). */
  scrcpyJarPath?: string
}

const bytesOf = (q: Frame[]) => q.reduce((n, f) => n + f.bytes.length, 0)

/**
 * 기기 칸(iOS 시뮬레이터·Android 에뮬레이터)의 목록·화면 세션·입력.
 * 기기마다 세션 하나를 화면들이 나눠 쓰고, 호스트마다 orca 터널 하나를 세션들이 나눠 쓴다.
 */
export class DeviceService {
  private readonly sessions = new Map<string, Session>()
  private readonly byDevice = new Map<string, Session>()
  private readonly tunnels = new Map<string, TunnelEntry>()

  constructor(private readonly opts: DeviceServiceOptions) {}

  private get deps() {
    return this.opts.deps
  }

  // ── 목록 ──

  async list(hostId: string): Promise<DeviceListResponse> {
    const conn = this.opts.connection(hostId)
    const [avail, orcaDevices] = await Promise.all([
      this.deps.emulator.availability(conn),
      this.deps.emulator.listDevices(conn),
    ])
    const mac = avail.platform === 'darwin'
    const state = (s: string): EmulatorDeviceSummary['state'] => {
      const v = s.toLowerCase()
      return v === 'booted' || v === 'booting' ? v : 'shutdown'
    }
    const more = (d: OrcaEmuDevice): Partial<EmulatorDeviceSummary> => ({
      ...(d.os ? { os: d.os } : {}),
      ...(d.physical ? { physical: true } : {}),
      ...(d.lastUsedAt ? { lastUsedAt: d.lastUsedAt } : {}),
      ...(d.unavailable !== undefined ? { unavailable: d.unavailable } : {}),
    })
    const devices: EmulatorDeviceSummary[] = []
    if (mac)
      for (const d of orcaDevices.filter((d) => d.backend === 'ios'))
        devices.push({ hostId, id: `ios:${d.id}`, platform: 'ios', name: d.name, state: state(d.state), ...more(d) })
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
      // 켜진 에뮬레이터는 터널 adb로 찾아 AVD 이름으로 맞춘다. adb가 없으면 orca 상태만 쓴다.
      const booted = await this.withAdb(hostId, async (adb) => {
        const out: { serial: string; avd: string }[] = []
        for (const d of await adb.devices()) {
          if (d.state !== 'device') continue
          out.push({ serial: d.serial, avd: await adb.avdName(d.serial).catch(() => '') })
        }
        return out
      }).catch(() => [])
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

  // ── 세션 ──

  /** 기기 화면 세션을 연다(이미 있으면 그 세션). 시작은 뒤에서 이어지고 상태는 화면에 알린다. */
  async open(hostId: string, deviceId: string, phone: boolean): Promise<string> {
    const { platform, orcaId } = parseDeviceId(deviceId)
    this.opts.connection(hostId)
    const key = `${hostId}\u0000${deviceId}`
    const cur = this.byDevice.get(key)
    if (cur && !cur.closed) {
      if (cur.state.state !== 'disconnected' && cur.state.state !== 'error') return cur.id
      this.closeSession(cur)
    }
    const s: Session = {
      id: randomUUID(),
      hostId,
      deviceId,
      platform,
      orcaId,
      phone,
      state: { type: 'status', state: 'starting' },
      viewers: new Set(),
      gen: 0,
      closers: [],
      tunnel: undefined,
      ios: undefined,
      video: undefined,
      android: undefined,
      rotation: 0,
      closed: false,
      idleTimer: undefined,
      retryTimer: undefined,
      limitTimer: undefined,
      lastJpeg: undefined,
      lastFrameAt: 0,
      config: undefined,
      gop: [],
      gopBroken: false,
      size: undefined,
      inputWarned: undefined,
      inputChain: Promise.resolve(),
      typing: undefined,
      orientation: undefined,
      physical: false,
      blocked: false,
      blockedAt: 0,
      touching: undefined,
    }
    this.sessions.set(s.id, s)
    this.byDevice.set(key, s)
    // 화면이 붙지 않으면 이 세션도 유휴로 닫힌다.
    this.armIdle(s)
    void this.begin(s)
    return s.id
  }

  /** 화면을 붙인다. 현재 상태와 바로 그릴 수 있는 프레임을 곧장 보낸다. 돌려준 함수로 뗀다. */
  attachViewer(sessionId: string, viewer: DeviceViewer): () => void {
    const s = this.sessions.get(sessionId)
    if (!s || s.closed) throw new DeviceSessionNotFound()
    const q: ViewerQueue = { v: viewer, queue: [], dropping: false, jpeg: false, asks: [], timer: undefined }
    s.viewers.add(q)
    clearTimeout(s.idleTimer)
    s.idleTimer = undefined
    viewer.status(s.state)
    if (s.platform === 'ios' && !s.video?.h264Path) {
      if (s.lastJpeg) q.queue.push(s.lastJpeg)
    } else {
      // 키프레임은 정지 화면에서 몇 초(iOS는 1분까지) 간격이라, 새 화면에 마지막 config·키·delta를 바로 준다.
      if (s.config) q.queue.push(s.config)
      q.queue.push(...s.gop)
      q.dropping = s.gopBroken
      if (s.gopBroken) this.refresh(s)
    }
    this.flush(q)
    this.syncVideo(s)
    return () => {
      if (!s.viewers.delete(q)) return
      clearTimeout(q.timer)
      if (s.closed) return
      if (s.viewers.size > 0) return this.syncVideo(s)
      // 끄는 중에 탭을 닫으면 기기에는 손가락이 눌린 채 남는다.
      if (s.touching) void this.input(s.id, { ...s.touching, phase: 'end' }).catch(() => undefined)
      this.armIdle(s)
    }
  }

  /** 화면이 받을 영상을 고른다. Android 영상은 키프레임이 자주 오고 JPEG가 없어 그대로 둔다. */
  want(sessionId: string, viewer: DeviceViewer, what: 'key' | 'jpeg'): void {
    const s = this.sessions.get(sessionId)
    const q = s && [...s.viewers].find((x) => x.v === viewer)
    if (!s || !q || s.platform !== 'ios') return
    if (what === 'key') return this.resync(s, q)
    if (q.jpeg) return
    q.jpeg = true
    q.dropping = false
    q.queue = s.lastJpeg ? [s.lastJpeg] : []
    this.flush(q)
    this.syncVideo(s)
  }

  /** 세션의 지금 상태(없으면 undefined). */
  status(sessionId: string): DeviceStatus | undefined {
    const s = this.sessions.get(sessionId)
    return s && !s.closed ? s.state : undefined
  }

  async input(sessionId: string, m: DeviceInput): Promise<void> {
    const s = this.sessions.get(sessionId)
    if (!s || s.closed) throw new DeviceSessionNotFound()
    // 붙는 중·끊긴 동안의 입력은 버린다(다시 붙은 뒤 엉뚱한 곳을 누르지 않게).
    if (s.state.state !== 'live') return
    if (m.type === 'touch') s.touching = m.phase === 'end' ? undefined : m
    if (s.ios) {
      // 받은 차례대로 보낸다(실측: "7","8",지우기가 "78"이 됐다).
      const ios = s.ios
      if (m.type === 'touch' && m.phase === 'begin') void this.checkBlocked(s, ios.udid)
      const typed = m.type === 'text' && !m.paste ? m : undefined
      // 글자마다 orca를 부르면 한글이 몇 초씩 밀린다. 앞 글을 보내는 동안 친 글은 모은다.
      if (typed && s.typing) {
        s.typing.text += typed.text
        return await s.typing.done
      }
      const item = typed ? { text: typed.text, done: Promise.resolve() } : undefined
      s.typing = item
      const run = s.inputChain.then(() => {
        if (!item) return this.iosInput(s, ios, m)
        if (s.typing === item) s.typing = undefined
        return this.iosInput(s, ios, { type: 'text', text: item.text })
      })
      if (item) item.done = run
      s.inputChain = run.catch(() => undefined)
      return await run
    }
    if (s.android) return await this.androidInput(s, s.android, m)
  }

  /**
   * 기기 자체를 끈다. 둘 다 orca emulator.shutdown(Android는 그 기기에서 `adb emu kill`)을 쓴다.
   * Android는 orca가 거절하면(그 orca가 SDK를 못 찾음 등) 터널 adb `reboot -p`로 끈다. emulator.kill은 부르지 않는다.
   */
  async shutdown(hostId: string, deviceId: string): Promise<void> {
    const { platform, orcaId } = parseDeviceId(deviceId)
    const conn = this.opts.connection(hostId)
    const cur = this.byDevice.get(`${hostId}\u0000${deviceId}`)
    if (platform === 'ios') await this.deps.emulator.shutdown(conn, orcaId)
    else
      try {
        // 실측: `reboot -p`로 끄면 quickboot가 꺼지는 중인 화면을 저장해 다음 부팅이 adb offline에 멈췄다.
        await this.deps.emulator.shutdown(conn, orcaId)
      } catch (e) {
        if (!(e instanceof OrcaRpcError)) throw e
        this.opts.log(`Android 끄기: orca 거절(${errorKind(e)}), 터널 adb로 끔`)
        await this.withAdb(hostId, async (adb) => {
          const serial = await findSerial(adb, orcaId).catch((err: unknown) => {
            throw adbError(err)
          })
          // 못 찾았는데 끈 척하면(204) 화면은 기기가 꺼졌다고 믿는다.
          if (!serial) throw new DeviceNotRunning()
          // orca의 거절에는 실제 휴대폰이라는 까닭도 있다. 휴대폰을 끄면 여기서 다시 켤 수 없다.
          if (!(await isEmulator(adb, serial))) throw new DeviceError('physical_device')
          await adb.shell(serial, 'reboot -p')
        })
      }
    if (cur && !cur.closed) {
      this.closeSession(cur)
    }
  }

  /** 서버 종료: 모든 세션과 터널을 닫는다. */
  closeAll(): void {
    for (const s of this.sessions.values()) this.closeSession(s)
    for (const e of this.tunnels.values()) {
      e.closing = true
      void e.promise.then(
        (t) => t.close(),
        () => undefined,
      )
    }
    this.tunnels.clear()
  }

  // ── 상태·타이머 ──

  private setState(s: Session, st: Omit<DeviceStatus, 'type'>): void {
    const live = st.state === 'live'
    const turn = live ? turnOf(s) : undefined
    s.state = {
      type: 'status',
      ...st,
      ...(turn ? { turn } : {}),
      ...(live && s.physical ? { physical: true } : {}),
      ...(live && s.blocked ? { blocked: true } : {}),
    }
    for (const q of s.viewers) {
      try {
        q.v.status(s.state)
      } catch {
        // 닫힌 화면
      }
    }
  }

  private armIdle(s: Session): void {
    clearTimeout(s.idleTimer)
    s.idleTimer = setTimeout(() => this.closeSession(s), IDLE_CLOSE_MS)
    s.idleTimer.unref?.()
  }

  private closeSession(s: Session): void {
    if (s.closed) return
    s.closed = true
    clearTimeout(s.idleTimer)
    clearTimeout(s.retryTimer)
    clearTimeout(s.limitTimer)
    this.teardown(s)
    this.sessions.delete(s.id)
    const key = `${s.hostId}\u0000${s.deviceId}`
    if (this.byDevice.get(key) === s) this.byDevice.delete(key)
    if (s.state.state !== 'disconnected' && s.state.state !== 'error') this.setState(s, { state: 'disconnected' })
    for (const q of s.viewers) clearTimeout(q.timer)
  }

  /** 지금 연결 자원을 모두 닫고 대기열·캐시를 비운다. 뒤에 오는 콜백은 세대로 버린다. */
  private teardown(s: Session): void {
    s.gen++
    for (const c of s.closers.splice(0).reverse()) {
      try {
        c()
      } catch {
        // 이미 닫힘
      }
    }
    s.ios = undefined
    s.video = undefined
    s.blocked = false
    s.blockedAt = 0
    s.android = undefined
    s.touching = undefined
    s.tunnel = undefined
    s.lastJpeg = undefined
    s.config = undefined
    s.gop = []
    s.gopBroken = false
    s.size = undefined
    for (const q of s.viewers) {
      q.queue = []
      q.dropping = false
    }
    this.release(s.hostId, s)
  }

  /** 스트림이 끝났다. 터널이 죽어서면 다시 붙고, 아니면(기기를 껐다 등) disconnected. */
  private lost(s: Session, gen: number): void {
    if (s.closed || gen !== s.gen) return
    const viaTunnel = s.tunnel?.closed === true
    this.teardown(s)
    if (viaTunnel) this.reconnect(s)
    else {
      this.opts.log(`기기 화면 끝남: ${s.platform}`)
      this.setState(s, { state: 'disconnected' })
    }
  }

  private reconnect(s: Session): void {
    this.opts.log(`기기 화면 다시 연결: ${s.platform}`)
    this.setState(s, { state: 'reconnecting' })
    clearTimeout(s.limitTimer)
    clearTimeout(s.retryTimer)
    const deadline = Date.now() + RECONNECT_LIMIT_MS
    s.limitTimer = setTimeout(() => {
      s.limitTimer = undefined
      if (s.closed || s.state.state !== 'reconnecting') return
      clearTimeout(s.retryTimer)
      this.teardown(s)
      this.setState(s, { state: 'disconnected' })
    }, RECONNECT_LIMIT_MS)
    s.limitTimer.unref?.()
    let step = 0
    const attempt = async () => {
      s.retryTimer = undefined
      if (s.closed || s.state.state !== 'reconnecting') return
      try {
        await this.start(s)
        clearTimeout(s.limitTimer)
        s.limitTimer = undefined
      } catch (e) {
        if (e instanceof Stale || s.closed || s.state.state !== 'reconnecting') return
        this.teardown(s)
        const delay = Math.min(1000 * 2 ** step++, RECONNECT_MAX_STEP_MS)
        if (Date.now() + delay >= deadline) return
        clearTimeout(s.retryTimer)
        s.retryTimer = setTimeout(() => void attempt(), delay)
        s.retryTimer.unref?.()
      }
    }
    clearTimeout(s.retryTimer)
    s.retryTimer = setTimeout(() => void attempt(), RECONNECT_FIRST_MS)
    s.retryTimer.unref?.()
  }

  // ── 시작 ──

  private async begin(s: Session): Promise<void> {
    try {
      await this.start(s)
    } catch (e) {
      if (e instanceof Stale || s.closed) return
      this.teardown(s)
      const code = e instanceof DeviceError ? e.code : 'open_failed'
      this.opts.log(`기기 화면 열기 실패: ${s.platform} ${code} (${errorKind(e)})`)
      this.setState(s, { state: 'error', code, message: clientMessage(code) })
    }
  }

  /** 터널을 잡고 기기 화면을 연다. 성공하면 live. 도중에 만든 자원은 s.closers에 둔다. */
  private async start(s: Session): Promise<void> {
    const gen = s.gen
    /** await 뒤에 부른다. 그 사이 정리됐으면 방금 만든 것을 닫고 그만둔다. */
    const keep = <T>(thing: T, close: (t: T) => void): T => {
      if (s.closed || s.gen !== gen) {
        try {
          close(thing)
        } catch {
          // 이미 닫힘
        }
        throw new Stale()
      }
      s.closers.push(() => close(thing))
      return thing
    }
    const conn = this.opts.connection(s.hostId)
    const tunnel = await this.acquire(s.hostId, s)
    if (s.closed || s.gen !== gen) throw new Stale()
    s.tunnel = tunnel
    try {
      if (s.platform === 'ios') await this.startIos(s, gen, conn, tunnel, keep)
      else await this.startAndroid(s, gen, conn, tunnel, keep)
    } catch (e) {
      // 시작 도중 정리됐으면(터널 끊김 → 다시 연결이 이미 돌고 있다) 이 실패는 버린다.
      if (e instanceof Stale || s.closed || s.gen !== gen) throw new Stale()
      // 터널이 죽었는데 아직 lost가 돌지 않았으면 여기서 다시 연결로 넘긴다.
      if (tunnel.closed) {
        this.lost(s, gen)
        throw new Stale()
      }
      throw e
    }
    // 시작하는 사이 터널이 죽었으면 바로 다시 붙는다.
    if (tunnel.closed) {
      this.lost(s, gen)
      throw new Stale()
    }
  }

  private async startIos(
    s: Session,
    gen: number,
    conn: OrcaConnection,
    tunnel: OrcaTunnel,
    keep: <T>(t: T, close: (t: T) => void) => T,
  ): Promise<void> {
    // worktree를 넘기지 않는다(사용자 결정): 그 기기의 orca 창·워크트리 활성 기기를 건드리지 않는다.
    const att = await this.deps.emulator.attach(conn, { device: s.orcaId, backend: 'ios' })
    keep(att, () => undefined)
    if (att.streamPort === null || !att.streamPath || att.codec !== 'mjpeg') throw new DeviceError('stream_unsupported')
    const port = att.streamPort
    const video: IosVideo = {
      tunnel,
      port,
      jpegPath: att.streamPath,
      h264Path: serveSimVideoPath(att.streamPath),
      h264: undefined,
      jpeg: undefined,
      moving: false,
      ptsMs: 0,
    }
    keep(video, (v) => {
      v.h264?.()
      v.jpeg?.()
    })
    s.video = video
    await this.openVideo(s, video)
    keep(video, () => undefined)

    let input: WebSocket | undefined
    if (att.inputPath) {
      const isock = keep(await tunnel.open(port), (d) => d.destroy())
      const ws = keep(
        new WebSocket(`ws://127.0.0.1:${port}${att.inputPath}`, {
          perMessageDeflate: false,
          createConnection: () => isock as never,
        }),
        (w) => w.terminate(),
      )
      // 붙자마자 지금 방향을 알려 온다.
      ws.on('message', (raw) => this.onServeSim(s, gen, raw as Buffer))
      await withTimeout(
        new Promise<void>((ok, fail) => {
          ws.once('open', () => ok())
          ws.once('error', fail)
          ws.once('unexpected-response', (_q, r) => fail(new Error(`serve-sim 입력 연결 거절 HTTP ${r.statusCode}`)))
        }),
      )
      // 열린 뒤의 오류는 입력만 못 보낸다(화면 끊김은 영상 연결이 알린다).
      ws.on('error', () => undefined)
      keep(ws, () => undefined)
      input = ws
    }
    s.ios = { udid: att.deviceId, input }
    // 입력 연결 전에 첫 그림이 왔으면 그 크기를 함께 알린다.
    this.setState(s, { state: 'live', ...s.size })
    // 시작하는 사이에 화면이 바뀌었을 수 있다.
    this.syncVideo(s)
    void this.checkBlocked(s, att.deviceId)
    this.watchIosFrames(s, gen, conn)
  }

  /** 지금 화면들이 그릴 수 있는 영상을 연다. 필요 없어진 연결은 닫는다. H.264가 안 되면 JPEG로 바꾼다. */
  private async openVideo(s: Session, v: IosVideo): Promise<void> {
    const viewers = [...s.viewers]
    const h264 = v.h264Path !== undefined && !(viewers.length > 0 && viewers.every((q) => q.jpeg))
    const jpeg = v.h264Path === undefined || viewers.some((q) => q.jpeg)
    if (!h264) {
      v.h264?.()
      v.h264 = undefined
      s.config = undefined
      s.gop = []
      s.gopBroken = false
    }
    if (!jpeg) {
      v.jpeg?.()
      v.jpeg = undefined
      s.lastJpeg = undefined
    }
    const opening: Promise<void>[] = []
    if (h264 && !v.h264)
      opening.push(
        this.openStream(s, v, 'h264').catch((e: unknown) => {
          if (e instanceof Stale || s.video !== v) throw new Stale()
          this.opts.log(`iOS H.264를 받지 못해 JPEG로 받음(${errorKind(e)})`)
          v.h264Path = undefined
          return this.openVideo(s, v)
        }),
      )
    if (jpeg && !v.jpeg) opening.push(this.openStream(s, v, 'jpeg'))
    await Promise.all(opening)
  }

  /** 화면이 붙거나 떠나 필요한 영상이 달라졌을 때. 받을 영상이 없으면 끊긴 것이다. */
  private syncVideo(s: Session): void {
    const v = s.video
    // 시작하는 중이면 startIos가 고른다.
    if (!v || !s.ios) return
    const gen = s.gen
    this.openVideo(s, v).catch((e: unknown) => {
      if (!(e instanceof Stale)) this.lost(s, gen)
    })
  }

  /** H.264에 새로 붙는다. serve-sim은 새 연결에 설정과 키프레임을 바로 준다. */
  private refresh(s: Session): void {
    const v = s.video
    // 아직 첫 조각을 기다리는 연결이면 곧 키프레임이 온다.
    if (!s.ios || !v?.h264 || !v.moving) return
    v.h264()
    v.h264 = undefined
    this.syncVideo(s)
  }

  /** 조각을 버린 화면이 다시 그릴 수 있게 한다. 자꾸 밀리는 화면은 최신 그림만 보내는 JPEG로 바꾼다. */
  private resync(s: Session, q: ViewerQueue): void {
    if (q.jpeg || !s.video?.h264Path) return
    const now = Date.now()
    q.asks = q.asks.filter((at) => now - at < RESYNC_WINDOW_MS)
    q.asks.push(now)
    if (q.asks.length > RESYNC_LIMIT) this.want(s.id, q.v, 'jpeg')
    else this.refresh(s)
  }

  /** serve-sim의 영상 연결 하나. 응답을 받으면 끝나고, 그 뒤의 끊김은 스스로 처리한다. */
  private async openStream(s: Session, v: IosVideo, kind: 'h264' | 'jpeg'): Promise<void> {
    const gen = s.gen
    const closers: Closer[] = []
    let open = true
    const close = () => {
      open = false
      for (const c of closers.splice(0).reverse()) c()
    }
    v[kind] = close
    if (kind === 'h264') v.moving = false
    const own = <T extends { destroy(): unknown }>(thing: T): T => {
      if (!open) {
        thing.destroy()
        throw new Stale()
      }
      closers.push(() => thing.destroy())
      return thing
    }
    const ended = () => {
      if (!open) return
      close()
      v[kind] = undefined
      // H.264만 끊겼으면 JPEG로 이어 본다. 기기가 꺼졌으면 그것도 열리지 않아 끊긴 것이 된다.
      if (kind === 'jpeg' || v.tunnel.closed) return this.lost(s, gen)
      v.h264Path = undefined
      this.syncVideo(s)
    }
    try {
      const sock = own(await v.tunnel.open(v.port))
      const req = own(
        httpRequest({
          host: '127.0.0.1',
          port: v.port,
          path: kind === 'h264' ? v.h264Path! : v.jpegPath,
          createConnection: () => sock as never,
        }),
      )
      const res = own(
        await withTimeout(
          new Promise<IncomingMessage>((ok, fail) => {
            req.once('response', ok)
            req.on('error', fail)
            req.end()
          }),
        ),
      )
      const boundary = /boundary="?([^";]+)"?/i.exec(res.headers['content-type'] ?? '')?.[1]
      if (res.statusCode !== 200 || (kind === 'jpeg') !== (boundary !== undefined))
        throw new DeviceError('stream_failed')
      let read: (chunk: Buffer) => void
      if (boundary !== undefined) {
        const parser = new MjpegParser(boundary, (jpeg) => open && this.onJpeg(s, gen, jpeg))
        read = (c) => parser.push(c)
      } else read = serveSimVideoReader((p) => open && this.onServeSimVideo(s, gen, v, p))
      res.on('data', (c: Buffer) => {
        if (!open) return
        try {
          read(c)
        } catch (e) {
          this.opts.log(`iOS 영상을 읽지 못함: ${kind} (${errorKind(e)})`)
          ended()
        }
      })
      for (const end of ['end', 'close', 'error']) res.once(end, ended)
    } catch (e) {
      if (!open) throw new Stale()
      close()
      v[kind] = undefined
      throw e
    }
  }

  /** Device Hub가 입력을 가로챘는지 본다. 화면에서 누를 때마다 부르되 자주 묻지는 않는다. */
  private async checkBlocked(s: Session, udid: string): Promise<void> {
    if (Date.now() - s.blockedAt < INPUT_CHECK_MS) return
    s.blockedAt = Date.now()
    const gen = s.gen
    const blocked = await this.deps.emulator.inputBlocked(this.opts.connection(s.hostId), udid).catch(() => undefined)
    if (blocked !== undefined && !s.closed && gen === s.gen) this.setBlocked(s, blocked)
  }

  private setBlocked(s: Session, blocked: boolean): void {
    if (s.blocked === blocked) return
    s.blocked = blocked
    if (s.state.state === 'live') this.setState(s, { state: 'live', ...s.size })
  }

  /**
   * orca가 시뮬레이터를 끄면(simctl shutdown만) serve-sim이 남아 영상 응답이 끝나지 않을 수 있다.
   * 그림이 IOS_FRAME_WATCHDOG_MS 동안 없으면 orca 목록을 보고, 기기가 켜져 있지 않을 때만 disconnected로 바꾼다.
   */
  private watchIosFrames(s: Session, gen: number, conn: OrcaConnection): void {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stale = () => s.closed || s.gen !== gen
    s.lastFrameAt = Date.now()
    const arm = (ms: number) => {
      timer = setTimeout(() => void check(), ms)
      timer.unref?.()
    }
    const check = async () => {
      if (stale()) return
      const quiet = Date.now() - s.lastFrameAt
      if (quiet < IOS_FRAME_WATCHDOG_MS) return arm(IOS_FRAME_WATCHDOG_MS - quiet)
      const devices = await this.deps.emulator.listDevices(conn).catch(() => undefined)
      if (stale()) return
      const d = devices?.find((x) => x.backend === 'ios' && x.id === s.orcaId)
      // 목록을 못 읽었거나 켜져 있으면 끊지 않는다(정지 화면에서 깜박이지 않게). 다음 공백까지 다시 기다린다.
      if (!devices || d?.state.toLowerCase() === 'booted') {
        s.lastFrameAt = Date.now()
        this.revive(s)
        return arm(IOS_FRAME_WATCHDOG_MS)
      }
      this.opts.log('기기 화면 멈춤(기기 꺼짐): ios')
      this.teardown(s)
      this.setState(s, { state: 'disconnected' })
    }
    arm(IOS_FRAME_WATCHDOG_MS)
    s.closers.push(() => clearTimeout(timer))
  }

  /** 켜진 기기에서 H.264가 멈췄다. 한 번 새로 붙어 보고, 그래도 오지 않으면 JPEG로 받는다. */
  private revive(s: Session): void {
    const v = s.video
    if (!v?.h264) return
    if (v.moving) return this.refresh(s)
    this.opts.log('iOS H.264가 오지 않아 JPEG로 받음')
    v.h264Path = undefined
    this.syncVideo(s)
  }

  private async startAndroid(
    s: Session,
    gen: number,
    conn: OrcaConnection,
    tunnel: OrcaTunnel,
    keep: <T>(t: T, close: (t: T) => void) => T,
  ): Promise<void> {
    const adb = this.deps.adb(() => tunnel.open(ADB_PORT))
    let serial = await findSerial(adb, s.orcaId).catch((e: unknown) => {
      throw adbError(e)
    })
    keep(serial, () => undefined)
    if (!serial) {
      // 꺼진 AVD는 orca에 한 번 켜 달라고 한다(orca가 부팅 완료까지 기다려 답한다).
      // orca가 실패로 답했을 때만 그 기기에서 켜도록 안내한다. 시간 초과·연결 오류는 거절이 아니다.
      try {
        serial = (await this.deps.emulator.attach(conn, { device: s.orcaId, backend: 'android' })).serial ?? undefined
      } catch (e) {
        if (e instanceof OrcaRpcError) {
          this.opts.log(`Android 켜기 거절: ${errorKind(e)}`)
          throw new DeviceError('android_boot_refused')
        }
        throw e
      }
      keep(serial, () => undefined)
      if (!serial) throw new DeviceError('android_boot_refused')
    }
    // 부팅 중인 기기(다른 곳에서 켜는 중이거나 다시 열기)에 scrcpy를 띄우면 곧바로 끝난다. 부팅 완료를 기다린다.
    await this.waitBooted(s, gen, adb, serial)
    const sc = keep(
      await this.deps.startScrcpy(adb, serial, {
        maxSize: s.phone ? PHONE_MAX_SIZE : DESKTOP_MAX_SIZE,
        bitRate: SCRCPY_BIT_RATE,
        ...(this.opts.scrcpyJarPath ? { jarPath: this.opts.scrcpyJarPath } : {}),
      }),
      (x) => x.close(),
    )
    sc.onPacket((p) => {
      if (s.closed || gen !== s.gen) return
      if (sc.width !== s.state.width || sc.height !== s.state.height)
        this.setState(s, { state: 'live', width: sc.width, height: sc.height })
      this.pushH264(s, p.kind, sc, p.ptsMs, p.data)
    })
    sc.onEnd(() => this.lost(s, gen))
    sc.onCopied((text) => {
      if (s.closed || gen !== s.gen) return
      for (const q of s.viewers) q.v.copied?.(text)
    })
    s.physical = !(await isEmulator(adb, serial))
    if (s.closed || gen !== s.gen) throw new Stale()
    s.android = { serial, adb, scrcpy: sc }
    this.setState(s, { state: 'live', width: sc.width, height: sc.height })
  }

  /** `sys.boot_completed`가 1이 될 때까지 1초마다 본다. 상태는 그대로(starting·reconnecting) 둔다. */
  private async waitBooted(s: Session, gen: number, adb: DeviceAdb, serial: string): Promise<void> {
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

  // ── 터널 ──

  private acquire(hostId: string, user: object): Promise<OrcaTunnel> {
    let e = this.tunnels.get(hostId)
    if (e?.tunnel?.closed) {
      this.tunnels.delete(hostId)
      e = undefined
    }
    if (!e) {
      const entry: TunnelEntry = { promise: undefined as never, users: new Set(), closing: false }
      entry.promise = this.deps.openTunnel(this.opts.connection(hostId), {
        onClosed: () => this.tunnelClosed(hostId, entry),
      })
      entry.promise.then(
        (t) => (entry.tunnel = t),
        () => {
          if (this.tunnels.get(hostId) === entry) this.tunnels.delete(hostId)
        },
      )
      this.tunnels.set(hostId, entry)
      e = entry
    }
    e.users.add(user)
    return e.promise
  }

  private release(hostId: string, user: object): void {
    const e = this.tunnels.get(hostId)
    if (!e || !e.users.delete(user) || e.users.size > 0) return
    this.tunnels.delete(hostId)
    e.closing = true
    void e.promise.then(
      (t) => t.close(),
      () => undefined,
    )
  }

  private tunnelClosed(hostId: string, entry: TunnelEntry): void {
    if (this.tunnels.get(hostId) === entry) this.tunnels.delete(hostId)
    if (entry.closing) return
    for (const s of this.sessions.values()) if (s.tunnel && s.tunnel === entry.tunnel && !s.closed) this.lost(s, s.gen)
  }

  /** 목록·끄기처럼 잠깐 adb를 쓸 때. 쓰는 세션이 없으면 끝나고 터널을 닫는다. */
  private async withAdb<T>(hostId: string, run: (adb: DeviceAdb) => Promise<T>): Promise<T> {
    const user = {}
    try {
      const tunnel = await this.acquire(hostId, user)
      return await run(this.deps.adb(() => tunnel.open(ADB_PORT)))
    } finally {
      this.release(hostId, user)
    }
  }

  // ── 프레임 ──

  private onServeSim(s: Session, gen: number, raw: Buffer): void {
    if (s.closed || gen !== s.gen || raw[0] !== SERVE_SIM_CONFIG_TAG) return
    let next: OrcaEmuOrientation | undefined
    try {
      const config = JSON.parse(raw.subarray(1).toString('utf8')) as { orientation?: unknown } | null
      next = IOS_ORIENTATIONS.find((o) => o === config?.orientation)
    } catch {
      return
    }
    if (!next || next === s.orientation) return
    s.orientation = next
    // 기기에서 돌린 뒤에도 회전 단추가 다음 방향으로 이어지게 한다.
    s.rotation = IOS_ORIENTATIONS.indexOf(next)
    if (s.state.state === 'live') this.setState(s, { state: 'live', ...s.size })
  }

  private onJpeg(s: Session, gen: number, jpeg: Buffer): void {
    if (s.closed || gen !== s.gen) return
    const size = jpegSize(jpeg)
    // 둘 다 받을 때는 H.264의 크기를 알린다(두 그림의 크기가 다르면 상태가 번갈아 바뀐다).
    if (size && !s.video?.h264) this.resize(s, size)
    const f: Frame = { kind: 1, bytes: encodeDeviceFrame(1, size?.width ?? 0, size?.height ?? 0, Date.now(), jpeg) }
    s.lastJpeg = f
    s.lastFrameAt = Date.now()
    for (const q of s.viewers) {
      if (!q.jpeg && s.video?.h264Path) continue
      q.queue = [f]
      this.flush(q)
    }
  }

  private resize(s: Session, size: { width: number; height: number }): void {
    if (size.width === s.size?.width && size.height === s.size.height) return
    s.size = size
    // 입력 연결까지 끝나야 live다. 그 전이면 크기만 기억한다.
    if (s.state.state === 'live') this.setState(s, { state: 'live', ...size })
  }

  private onServeSimVideo(s: Session, gen: number, v: IosVideo, p: ServeSimVideoPacket): void {
    if (s.closed || gen !== s.gen) return
    v.moving = true
    s.lastFrameAt = Date.now()
    if (p.size) this.resize(s, p.size)
    // 같은 시각이 두 번 나오지 않게 한다.
    v.ptsMs = Math.max(Date.now(), v.ptsMs + 0.1)
    this.pushH264(s, p.kind, s.size ?? { width: 0, height: 0 }, v.ptsMs, p.data)
  }

  private pushH264(
    s: Session,
    what: 'config' | 'key' | 'delta',
    size: { width: number; height: number },
    ptsMs: number,
    data: Uint8Array,
  ): void {
    const kind: DeviceFrameKind = what === 'config' ? 2 : what === 'key' ? 3 : 4
    const f: Frame = { kind, bytes: encodeDeviceFrame(kind, size.width, size.height, ptsMs, data) }
    // 새 화면용 캐시
    if (kind === 2) s.config = f
    else if (kind === 3) {
      s.gop = [f]
      s.gopBroken = false
    } else if (!s.gopBroken) {
      s.gop.push(f)
      if (bytesOf(s.gop) > H264_QUEUE_LIMIT) {
        s.gop = s.gop.slice(0, 1)
        s.gopBroken = true
      }
    }
    for (const q of s.viewers) {
      if (q.jpeg) continue
      if (kind === 2) q.queue.push(f)
      else if (kind === 3) {
        // 키프레임 앞의 밀린 프레임은 필요 없다. 아직 못 보낸 config만 남긴다.
        const cfg = q.queue.filter((x) => x.kind === 2).at(-1)
        q.queue = cfg ? [cfg, f] : [f]
        q.dropping = false
      } else {
        if (q.dropping) continue
        q.queue.push(f)
        if (bytesOf(q.queue) > H264_QUEUE_LIMIT) {
          q.queue = q.queue.filter((x) => x.kind !== 4)
          q.dropping = true
          if (s.video) this.resync(s, q)
        }
      }
      this.flush(q)
    }
  }

  /** 버퍼가 한도 안이면 대기열을 보낸다. 막혔으면 잠시 뒤 다시 본다. */
  private flush(q: ViewerQueue): void {
    try {
      while (q.queue.length > 0 && q.v.bufferedAmount() <= VIEWER_BUFFER_LIMIT) q.v.frame(q.queue.shift()!.bytes)
    } catch {
      q.queue = []
      return
    }
    if (q.queue.length > 0 && !q.timer) {
      q.timer = setTimeout(() => {
        q.timer = undefined
        this.flush(q)
      }, FLUSH_POLL_MS)
      q.timer.unref?.()
    }
  }

  // ── 입력 ──

  private async iosInput(s: Session, ios: NonNullable<Session['ios']>, m: DeviceInput): Promise<void> {
    const conn = this.opts.connection(s.hostId)
    const send = (tag: number, body: object) => {
      if (ios.input?.readyState !== WebSocket.OPEN) {
        // 입력 WS가 없거나 닫혔다. 조용히 버리지 않고 상태가 바뀔 때마다 한 번 알린다.
        if (s.inputWarned === s.state) return
        s.inputWarned = s.state
        throw new DeviceError('input_failed')
      }
      ios.input.send(Buffer.concat([Buffer.from([tag]), Buffer.from(JSON.stringify(body))]))
    }
    switch (m.type) {
      case 'touch':
        return send(SERVE_SIM_TOUCH_TAG, { type: m.phase, x: m.x, y: m.y, ...(m.edge ? { edge: m.edge } : {}) })
      case 'key': {
        const usage = IOS_KEY_USAGE[m.key]
        if (m.shift) send(SERVE_SIM_KEYBOARD_TAG, { type: 'down', usage: IOS_SHIFT_USAGE })
        send(SERVE_SIM_KEYBOARD_TAG, { type: 'down', usage })
        send(SERVE_SIM_KEYBOARD_TAG, { type: 'up', usage })
        if (m.shift) send(SERVE_SIM_KEYBOARD_TAG, { type: 'up', usage: IOS_SHIFT_USAGE })
        return
      }
      case 'text': {
        const text = m.text.replaceAll('\r', '')
        if (m.paste || !isUSKeyboardText(text)) return await this.deps.emulator.paste(conn, ios.udid, text)
        try {
          return await this.deps.emulator.type(conn, ios.udid, text)
        } catch (e) {
          if (e instanceof OrcaRpcError && e.code === EMULATOR_INPUT_BLOCKED) this.setBlocked(s, true)
          // 시뮬레이터의 자판이 영문 배열이 아니면 orca가 영문도 붙여 넣으려다 거절한다.
          if (!(e instanceof OrcaRpcError) || e.code !== 'emulator_no_active') throw e
          return await this.deps.emulator.paste(conn, ios.udid, text)
        }
      }
      case 'button':
        // iOS에는 뒤로·최근 앱 버튼이 없다.
        if (m.name === 'back' || m.name === 'recents') return
        if (m.name === 'volumeUp' || m.name === 'volumeDown')
          return send(SERVE_SIM_BUTTON_TAG, { button: m.name, page: 0x0c, usage: IOS_VOLUME_USAGE[m.name] })
        return await this.deps.emulator.button(conn, ios.udid, m.name === 'lock' ? 'side_button' : 'home')
      case 'rotate':
        s.rotation = (s.rotation + 1) % IOS_ORIENTATIONS.length
        return await this.deps.emulator.rotate(conn, ios.udid, IOS_ORIENTATIONS[s.rotation]!)
    }
  }

  private async androidInput(s: Session, a: NonNullable<Session['android']>, m: DeviceInput): Promise<void> {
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
}

/** iOS 시작의 한 단계를 IOS_START_TIMEOUT_MS로 묶는다. 넘으면 open_failed. */
function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_ok, fail) => {
    timer = setTimeout(() => fail(new DeviceError('open_failed')), IOS_START_TIMEOUT_MS)
  })
  return Promise.race([p, limit]).finally(() => clearTimeout(timer))
}

/** orca 기기 id(AVD 이름 또는 adb serial)에 맞는 켜진 에뮬레이터 serial. */
/** 에뮬레이터인지. 모르면 아니라고 본다(실제 휴대폰을 끄지 않게). */
async function isEmulator(adb: DeviceAdb, serial: string): Promise<boolean> {
  if (/^emulator-\d+$/.test(serial)) return true
  // 네트워크로 붙은 에뮬레이터는 serial로 알 수 없다.
  const out = await adb.shell(serial, 'getprop ro.boot.qemu; getprop ro.kernel.qemu').catch(() => '')
  return out.split(/\s+/).includes('1')
}

/** iOS 그림을 바로 세울 각도. 가로로 온 그림은 이미 서 있다. */
function turnOf(s: Session): DeviceStatus['turn'] {
  if (s.platform !== 'ios') return undefined
  if (s.orientation === 'portrait_upside_down') return 180
  if (s.size && s.size.width > s.size.height) return undefined
  return s.orientation === 'landscape_left' ? 90 : s.orientation === 'landscape_right' ? -90 : undefined
}

async function findSerial(adb: DeviceAdb, orcaId: string): Promise<string | undefined> {
  const booted = (await adb.devices()).filter((d) => d.state === 'device')
  if (booted.some((d) => d.serial === orcaId)) return orcaId
  for (const d of booted) if ((await adb.avdName(d.serial).catch(() => '')) === orcaId) return d.serial
  return undefined
}

/**
 * 로그에 남길 오류 종류. 원문(message)은 serial·udid·경로가 섞일 수 있어 쓰지 않고,
 * 이름과 고정 식별자(adb 상태, orca 오류 코드·메서드, errno 코드)만 쓴다.
 */
export function errorKind(e: unknown): string {
  if (!(e instanceof Error)) return typeof e
  const name = /^\w{1,40}$/.test(e.name) ? e.name : 'Error'
  const ident = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9_.-]{1,60}$/.test(v) ? v : undefined)
  let detail: string | undefined
  if (e instanceof DeviceError) detail = ident(e.code)
  else if (e instanceof AdbError) detail = e.status
  else if (e instanceof OrcaRpcError || e instanceof TunnelOpenError) detail = ident(e.code)
  else if (e instanceof UnexpectedOrcaResponse) detail = ident(e.method)
  else {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string' && /^E[A-Z0-9_]{1,30}$/.test(code)) detail = code
  }
  return detail ? `${name}/${detail}` : name
}

/** 터널이 adb 포트를 열지 못했으면(adb 서버가 꺼짐) 안내 오류로 바꾼다. */
function adbError(e: unknown): Error {
  if (e instanceof TunnelOpenError && e.code === 'destination_error') return new DeviceError('adb_not_running')
  return e as Error
}

/** JPEG SOF 마커에서 폭·높이를 읽는다. 못 찾으면 undefined. */
export function jpegSize(b: Buffer): { width: number; height: number } | undefined {
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined
  let i = 2
  while (i + 9 <= b.length) {
    if (b[i] !== 0xff) return undefined
    const m = b[i + 1]!
    if (m === 0xff) {
      i++
      continue
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) {
      i += 2
      continue
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }
    i += 2 + b.readUInt16BE(i + 2)
  }
  return undefined
}

/** multipart/x-mixed-replace 본문을 JPEG 단위로 자른다. Content-Length가 있으면 그 길이로, 없으면 다음 경계까지. */
export class MjpegParser {
  private buf: Buffer = Buffer.alloc(0)
  /** 본문을 읽는 중이면 길이(-1이면 다음 경계까지). */
  private need: number | undefined
  private readonly delim: Buffer
  private readonly nextDelim: Buffer

  constructor(
    boundary: string,
    private readonly onFrame: (jpeg: Buffer) => void,
  ) {
    const d = boundary.startsWith('--') ? boundary : `--${boundary}`
    this.delim = Buffer.from(d)
    this.nextDelim = Buffer.from(`\r\n${d}`)
  }

  push(chunk: Buffer): void {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
    for (;;) {
      if (this.need === undefined) {
        const start = this.buf.indexOf(this.delim)
        if (start < 0) {
          this.buf = this.buf.subarray(Math.max(0, this.buf.length - this.delim.length))
          break
        }
        const headEnd = this.buf.indexOf('\r\n\r\n', start)
        if (headEnd < 0) {
          this.buf = this.buf.subarray(start)
          break
        }
        const headers = this.buf.subarray(start + this.delim.length, headEnd).toString('latin1')
        const len = /content-length:\s*(\d+)/i.exec(headers)?.[1]
        this.need = len === undefined ? -1 : Number(len)
        this.buf = this.buf.subarray(headEnd + 4)
      }
      if (this.need >= 0) {
        if (this.buf.length < this.need) break
        this.onFrame(Buffer.from(this.buf.subarray(0, this.need)))
        this.buf = this.buf.subarray(this.need)
      } else {
        const next = this.buf.indexOf(this.nextDelim)
        if (next < 0) break
        this.onFrame(Buffer.from(this.buf.subarray(0, next)))
        this.buf = this.buf.subarray(next + 2)
      }
      this.need = undefined
    }
    if (this.buf.length > MJPEG_BUFFER_LIMIT) {
      this.buf = Buffer.alloc(0)
      this.need = undefined
    }
  }
}
