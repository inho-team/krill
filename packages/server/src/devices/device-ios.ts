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
 * If a live iOS session gets no image for this long, check orca's list to see whether the device was turned off (ms).
 * serve-sim sends about 4 images a second even for a still screen, so a 10-second gap is abnormal. If the device is on, only reattach the video and wait.
 */
export const IOS_FRAME_WATCHDOG_MS = 10_000
/** Interval (ms) for rechecking on press whether Device Hub has captured the input. */
export const INPUT_CHECK_MS = 5_000

/** Tags of serve-sim input WebSocket messages (same as orca emulator-pane). */
const SERVE_SIM_TOUCH_TAG = 0x03
const SERVE_SIM_KEYBOARD_TAG = 0x06
/** iOS special keys → HID usage (the table in orca shared/emulator/emulator-keyboard-frame.ts). */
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
/** Message with which serve-sim reports the screen orientation. */
const SERVE_SIM_CONFIG_TAG = 0x82
/** Volume buttons (HID Consumer page). */
const IOS_VOLUME_USAGE = { volumeUp: 0xe9, volumeDown: 0xea }
/** Each press of the rotate button turns clockwise. Android user_rotation is the index in this order (0..3). */
const IOS_ORIENTATIONS: OrcaEmuOrientation[] = ['portrait', 'landscape_right', 'portrait_upside_down', 'landscape_left']

export async function startIos(start: DeviceStart): Promise<void> {
  const { s, gen, conn, tunnel, keep, opts, lost } = start
  // Do not pass worktree (user's decision): the orca window and the worktree's active device on that device are left alone.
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
    // Reports the current orientation as soon as it attaches.
    ws.on('message', (raw) => onServeSim(s, gen, raw as Buffer))
    await withTimeout(
      new Promise<void>((ok, fail) => {
        ws.once('open', () => ok())
        ws.once('error', fail)
        ws.once('unexpected-response', (_q, r) =>
          fail(new Error(`serve-sim refused the input connection: HTTP ${r.statusCode}`)),
        )
      }),
    )
    // After opening, an error only means input cannot be sent (the video connection reports a lost screen).
    ws.on('error', () => undefined)
    keep(ws, () => undefined)
    input = ws
  }
  s.ios = { udid: att.deviceId, input }
  // If the first image came before the input connection, report its size along with it.
  setState(s, { state: 'live', ...s.size })
  // The screens may have changed while starting.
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
  // Keeps the rotate button moving to the next orientation even after rotating on the device.
  s.rotation = IOS_ORIENTATIONS.indexOf(next)
  if (s.state.state === 'live') setState(s, { state: 'live', ...s.size })
}

/** Checks whether Device Hub has captured the input. Called on every press on the screen, but does not ask often. */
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
 * When orca turns off a simulator (simctl shutdown only), serve-sim may remain and the video response may never end.
 * If there is no image for IOS_FRAME_WATCHDOG_MS, check orca's list and switch to disconnected only when the device is not on.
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
    // If the list could not be read or the device is on, do not disconnect (so a still screen does not flicker). Wait again until the next gap.
    if (!devices || d?.state.toLowerCase() === 'booted') {
      s.lastFrameAt = Date.now()
      revive(s)
      return arm(IOS_FRAME_WATCHDOG_MS)
    }
    opts.log('device screen stopped (device off): ios')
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
      // The input WS is missing or closed. Do not drop input silently; report it once per state change.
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
      // iOS has no back or recent apps button.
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
    // If the simulator's keyboard is not an English layout, orca tries to paste even English text and refuses.
    if (!(e instanceof OrcaRpcError) || e.code !== 'emulator_no_active') throw e
    return await opts.deps.emulator.paste(conn, udid, text)
  }
}
