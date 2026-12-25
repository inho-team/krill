import { request as httpRequest, type IncomingMessage } from 'node:http'
import type { OrcaEmuOrientation } from '@pitter/orca-client'
import type { DeviceInput } from '@pitter/protocol'
import WebSocket from 'ws'
import { DeviceError } from './device-errors.js'
import { onJpeg } from './device-frames.js'
import { setState, type DeviceServiceOptions, type DeviceStart, type Session } from './device-session.js'
import { MjpegParser } from './mjpeg.js'

/** iOS 화면 응답·입력 연결을 기다리는 한도(ms). */
export const IOS_START_TIMEOUT_MS = 10_000
/**
 * live iOS 세션에서 JPEG가 이만큼 오지 않으면 기기가 꺼졌는지 orca 목록으로 본다(ms).
 * 정지 화면도 serve-sim이 초당 ~4장을 보내므로 10초 공백은 이상하다. 켜져 있으면 끊지 않고 계속 기다린다.
 */
export const IOS_FRAME_WATCHDOG_MS = 10_000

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
}
/** 회전 버튼을 누를 때마다 시계 방향으로 돈다. Android user_rotation은 이 순서의 번호(0..3)다. */
const IOS_ORIENTATIONS: OrcaEmuOrientation[] = ['portrait', 'landscape_right', 'portrait_upside_down', 'landscape_left']

export async function startIos(start: DeviceStart): Promise<void> {
  const { s, gen, conn, tunnel, keep, opts, lost } = start
  // worktree를 넘기지 않는다(사용자 결정): 그 기기의 orca 창·워크트리 활성 기기를 건드리지 않는다.
  const att = await opts.deps.emulator.attach(conn, { device: s.orcaId, backend: 'ios' })
  keep(att, () => undefined)
  if (att.streamPort === null || !att.streamPath || att.codec !== 'mjpeg') throw new DeviceError('stream_unsupported')
  const port = att.streamPort
  const sock = keep(await tunnel.open(port), (d) => d.destroy())
  const req = httpRequest({
    host: '127.0.0.1',
    port,
    path: att.streamPath,
    createConnection: () => sock as never,
  })
  keep(req, (r) => r.destroy())
  const res = await withTimeout(
    new Promise<IncomingMessage>((ok, fail) => {
      req.once('response', ok)
      req.once('error', fail)
      req.end()
    }),
  )
  keep(res, (r) => r.destroy())
  const boundary = /boundary="?([^";]+)"?/i.exec(res.headers['content-type'] ?? '')?.[1]
  if (res.statusCode !== 200 || !boundary) throw new DeviceError('stream_failed')
  const parser = new MjpegParser(boundary, (jpeg) => onJpeg(s, gen, jpeg))
  res.on('data', (c: Buffer) => parser.push(c))
  res.once('end', () => lost())
  res.once('close', () => lost())
  res.once('error', () => lost())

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
    await withTimeout(
      new Promise<void>((ok, fail) => {
        ws.once('open', () => ok())
        ws.once('error', fail)
        ws.once('unexpected-response', (_q, r) => fail(new Error(`serve-sim 입력 연결 거절 HTTP ${r.statusCode}`)))
      }),
    )
    // 열린 뒤의 오류는 입력만 못 보낸다(화면 끊김은 MJPEG가 알린다).
    ws.on('error', () => undefined)
    keep(ws, () => undefined)
    input = ws
  }
  s.ios = { udid: att.deviceId, input }
  // 입력 연결 전에 첫 JPEG가 왔으면 그 크기를 함께 알린다.
  setState(s, { state: 'live', ...s.size })
  watchIosFrames(start)
}

/**
 * orca가 시뮬레이터를 끄면(simctl shutdown만) serve-sim이 남아 MJPEG 응답이 끝나지 않을 수 있다.
 * JPEG가 IOS_FRAME_WATCHDOG_MS 동안 없으면 orca 목록을 보고, 기기가 켜져 있지 않을 때만 disconnected로 바꾼다.
 */
function watchIosFrames({ s, gen, conn, opts, stop }: DeviceStart): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const stale = () => s.closed || s.gen !== gen
  s.lastJpegAt = Date.now()
  const arm = (ms: number) => {
    timer = setTimeout(() => void check(), ms)
    timer.unref?.()
  }
  const check = async () => {
    if (stale()) return
    const quiet = Date.now() - s.lastJpegAt
    if (quiet < IOS_FRAME_WATCHDOG_MS) return arm(IOS_FRAME_WATCHDOG_MS - quiet)
    const devices = await opts.deps.emulator.listDevices(conn).catch(() => undefined)
    if (stale()) return
    const d = devices?.find((x) => x.backend === 'ios' && x.id === s.orcaId)
    // 목록을 못 읽었거나 켜져 있으면 끊지 않는다(정지 화면에서 깜박이지 않게). 다음 공백까지 다시 기다린다.
    if (!devices || d?.state.toLowerCase() === 'booted') {
      s.lastJpegAt = Date.now()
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
      return send(SERVE_SIM_TOUCH_TAG, { type: m.phase, x: m.x, y: m.y })
    case 'key': {
      const usage = IOS_KEY_USAGE[m.key]
      send(SERVE_SIM_KEYBOARD_TAG, { type: 'down', usage })
      send(SERVE_SIM_KEYBOARD_TAG, { type: 'up', usage })
      return
    }
    case 'text':
      return await opts.deps.emulator.type(conn, ios.udid, m.text)
    case 'button':
      // iOS에는 뒤로 버튼이 없다.
      if (m.name === 'back') return
      return await opts.deps.emulator.button(conn, ios.udid, m.name === 'lock' ? 'side_button' : 'home')
    case 'rotate':
      s.rotation = (s.rotation + 1) % IOS_ORIENTATIONS.length
      return await opts.deps.emulator.rotate(conn, ios.udid, IOS_ORIENTATIONS[s.rotation]!)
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
