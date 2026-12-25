import {
  EMULATOR_INPUT_BLOCKED,
  isUSKeyboardText,
  OrcaRpcError,
  serveSimVideoPath,
  type OrcaEmuOrientation,
} from '@pitter/orca-client'
import type { DeviceInput } from '@pitter/protocol'
import WebSocket from 'ws'
import { DeviceError } from './device-errors.js'
import { setState, type DeviceServiceOptions, type DeviceStart, type IosVideo, type Session } from './device-session.js'
import { openVideo, resync, revive, syncVideo, withTimeout } from './device-video.js'

/**
 * live iOS 세션에서 그림이 이만큼 오지 않으면 기기가 꺼졌는지 orca 목록으로 본다(ms).
 * 정지 화면도 serve-sim이 초당 ~4장을 보내므로 10초 공백은 이상하다. 켜져 있으면 영상만 다시 붙이고 기다린다.
 */
export const IOS_FRAME_WATCHDOG_MS = 10_000
/** 누를 때 Device Hub가 입력을 가로챘는지 다시 보는 간격(ms). */
export const INPUT_CHECK_MS = 5_000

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
/** 회전 버튼을 누를 때마다 시계 방향으로 돈다. Android user_rotation은 이 순서의 번호(0..3)다. */
const IOS_ORIENTATIONS: OrcaEmuOrientation[] = ['portrait', 'landscape_right', 'portrait_upside_down', 'landscape_left']

export async function startIos(start: DeviceStart): Promise<void> {
  const { s, gen, conn, tunnel, keep, opts, lost } = start
  // worktree를 넘기지 않는다(사용자 결정): 그 기기의 orca 창·워크트리 활성 기기를 건드리지 않는다.
  const att = await opts.deps.emulator.attach(conn, { device: s.orcaId, backend: 'ios' })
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
    log: opts.log,
    lost,
    behind: (q) => resync(s, q),
  }
  keep(video, (v) => {
    v.h264?.()
    v.jpeg?.()
  })
  s.video = video
  await openVideo(s, video)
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
    ws.on('message', (raw) => onServeSim(s, gen, raw as Buffer))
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
  setState(s, { state: 'live', ...s.size })
  // 시작하는 사이에 화면이 바뀌었을 수 있다.
  syncVideo(s)
  void checkBlocked(s, att.deviceId, opts)
  watchIosFrames(start)
}

function onServeSim(s: Session, gen: number, raw: Buffer): void {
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
  if (s.state.state === 'live') setState(s, { state: 'live', ...s.size })
}

/** Device Hub가 입력을 가로챘는지 본다. 화면에서 누를 때마다 부르되 자주 묻지는 않는다. */
export async function checkBlocked(s: Session, udid: string, opts: DeviceServiceOptions): Promise<void> {
  if (Date.now() - s.blockedAt < INPUT_CHECK_MS) return
  s.blockedAt = Date.now()
  const gen = s.gen
  const blocked = await opts.deps.emulator.inputBlocked(opts.connection(s.hostId), udid).catch(() => undefined)
  if (blocked !== undefined && !s.closed && gen === s.gen) setBlocked(s, blocked)
}

function setBlocked(s: Session, blocked: boolean): void {
  if (s.blocked === blocked) return
  s.blocked = blocked
  if (s.state.state === 'live') setState(s, { state: 'live', ...s.size })
}

/**
 * orca가 시뮬레이터를 끄면(simctl shutdown만) serve-sim이 남아 영상 응답이 끝나지 않을 수 있다.
 * 그림이 IOS_FRAME_WATCHDOG_MS 동안 없으면 orca 목록을 보고, 기기가 켜져 있지 않을 때만 disconnected로 바꾼다.
 */
function watchIosFrames({ s, gen, conn, opts, stop }: DeviceStart): void {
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
    const devices = await opts.deps.emulator.listDevices(conn).catch(() => undefined)
    if (stale()) return
    const d = devices?.find((x) => x.backend === 'ios' && x.id === s.orcaId)
    // 목록을 못 읽었거나 켜져 있으면 끊지 않는다(정지 화면에서 깜박이지 않게). 다음 공백까지 다시 기다린다.
    if (!devices || d?.state.toLowerCase() === 'booted') {
      s.lastFrameAt = Date.now()
      revive(s)
      return arm(IOS_FRAME_WATCHDOG_MS)
    }
    opts.log('기기 화면 멈춤(기기 꺼짐): ios')
    stop()
  }
  arm(IOS_FRAME_WATCHDOG_MS)
  s.closers.push(() => clearTimeout(timer))
}

export async function iosInput(
  s: Session,
  ios: NonNullable<Session['ios']>,
  m: DeviceInput,
  opts: DeviceServiceOptions,
): Promise<void> {
  const conn = opts.connection(s.hostId)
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
    case 'text':
      return await iosText(s, ios.udid, m, opts)
    case 'button':
      // iOS에는 뒤로·최근 앱 버튼이 없다.
      if (m.name === 'back' || m.name === 'recents') return
      if (m.name === 'volumeUp' || m.name === 'volumeDown')
        return send(SERVE_SIM_BUTTON_TAG, { button: m.name, page: 0x0c, usage: IOS_VOLUME_USAGE[m.name] })
      return await opts.deps.emulator.button(conn, ios.udid, m.name === 'lock' ? 'side_button' : 'home')
    case 'rotate':
      s.rotation = (s.rotation + 1) % IOS_ORIENTATIONS.length
      return await opts.deps.emulator.rotate(conn, ios.udid, IOS_ORIENTATIONS[s.rotation]!)
  }
}

async function iosText(
  s: Session,
  udid: string,
  m: Extract<DeviceInput, { type: 'text' }>,
  opts: DeviceServiceOptions,
): Promise<void> {
  const conn = opts.connection(s.hostId)
  const text = m.text.replaceAll('\r', '')
  if (m.paste || !isUSKeyboardText(text)) return await opts.deps.emulator.paste(conn, udid, text)
  try {
    return await opts.deps.emulator.type(conn, udid, text)
  } catch (e) {
    if (e instanceof OrcaRpcError && e.code === EMULATOR_INPUT_BLOCKED) setBlocked(s, true)
    // 시뮬레이터의 자판이 영문 배열이 아니면 orca가 영문도 붙여 넣으려다 거절한다.
    if (!(e instanceof OrcaRpcError) || e.code !== 'emulator_no_active') throw e
    return await opts.deps.emulator.paste(conn, udid, text)
  }
}
