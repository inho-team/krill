import type { OrcaConnection, OrcaEmuOrientation, OrcaTunnel, ScrcpySession } from '@pitter/orca-client'
import type { DeviceFrameKind, DeviceInput, DeviceStatus } from '@pitter/protocol'
import type WebSocket from 'ws'
import type { DeviceAdb, OrcaDeps } from '../orca/orca-deps.js'
import type { Platform } from './device-errors.js'

export type DeviceViewer = {
  status(s: DeviceStatus): void
  frame(b: Uint8Array): void
  /** Text copied on the device. */
  copied?(text: string): void
  bufferedAmount(): number
  /**
   * A screen that said it can take iOS video as H.264 (if it cannot decode it, it asks for JPEG).
   * A screen that did not say so is an app that drew only JPEG (phones up to v0.5.0).
   */
  h264?: boolean
}

export type Frame = { kind: DeviceFrameKind; bytes: Uint8Array }

export type ViewerQueue = {
  v: DeviceViewer
  queue: Frame[]
  /** H.264: overflowed, dropping deltas until the next keyframe. */
  dropping: boolean
  /** A screen that cannot take H.264 and gets JPEG. */
  jpeg: boolean
  /** When it asked for a keyframe again (ms). */
  asks: number[]
  timer: ReturnType<typeof setTimeout> | undefined
}

/** Resources to clean up before the session starts again. */
export type Closer = () => void

/**
 * Video of an iOS screen. Received as H.264, or as JPEG if that fails. If some screen draws only JPEG, both are received.
 * h264 and jpeg are functions that close the connection (present only while opening or open).
 */
export type IosVideo = {
  tunnel: OrcaTunnel
  port: number
  jpegPath: string
  /** If missing, H.264 is not used. */
  h264Path: string | undefined
  h264: Closer | undefined
  jpeg: Closer | undefined
  /** The current H.264 connection has delivered video. */
  moving: boolean
  /** Time of the last H.264 frame. serve-sim does not give times. */
  ptsMs: number
  log: (line: string) => void
  /** There is no video to receive. Same as lost in DeviceStart. */
  lost: () => void
  /** This screen fell behind and dropped pieces. */
  behind: (q: ViewerQueue) => void
}

export type Session = {
  id: string
  hostId: string
  deviceId: string
  platform: Platform
  orcaId: string
  phone: boolean
  state: DeviceStatus
  viewers: Set<ViewerQueue>
  /** Generation of the start attempt. Raised on cleanup so that late starts and callbacks are dropped. */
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
  // Frames to give a new screen right away
  lastJpeg: Frame | undefined
  /** When the last image was received (for iOS monitoring). */
  lastFrameAt: number
  config: Frame | undefined
  /** The last keyframe and the deltas after it. */
  gop: Frame[]
  /** The gop passed the limit and deltas were dropped (new screens wait for the next keyframe). */
  gopBroken: boolean
  /** The state already reported as unable to send input (reported only once per state). */
  inputWarned: DeviceStatus | undefined
  /** Last screen size seen (for iOS, from the received image). Reported when switching to live. */
  size: { width: number; height: number } | undefined
  /** Order of iOS input. Text (orca RPC) is slow and keys and touches (WS) are fast, so the next input is sent after the previous one finishes. */
  inputChain: Promise<void>
  /** iOS text waiting its turn. Text typed after it is appended here and sent at once. */
  typing: { text: string; done: Promise<void> } | undefined
  /** Orientation of the iOS screen (reported by serve-sim). */
  orientation: OrcaEmuOrientation | undefined
  physical: boolean
  /** Whether Device Hub has captured the input, and when that was last checked. */
  blocked: boolean
  blockedAt: number
  /** The spot being pressed. When the screen leaves, the finger is lifted. */
  touching: Extract<DeviceInput, { type: 'touch' }> | undefined
}

/** When a start was dropped partway (cleanup or close came first). Does not change the state. */
export class Stale extends Error {}

export type DeviceServiceOptions = {
  deps: Pick<OrcaDeps, 'openTunnel' | 'emulator' | 'adb' | 'startScrcpy'>
  connection: (hostId: string) => OrcaConnection
  log: (line: string) => void
  /** Path of the scrcpy-server jar. The bundled desktop app passes a path in its resources folder. Without it, the orca-client default (vendor). */
  scrcpyJarPath?: string
}

/** One attempt to open a session. Shared by the iOS and Android starts. */
export type DeviceStart = {
  s: Session
  /** The generation of this attempt. If it differs from s.gen, it was already dropped. */
  gen: number
  conn: OrcaConnection
  tunnel: OrcaTunnel
  /** Called after an await. If cleaned up meanwhile, closes what was just created and gives up. */
  keep: <T>(thing: T, close: (t: T) => void) => T
  opts: DeviceServiceOptions
  /** The stream ended. DeviceService decides whether to reattach. */
  lost: () => void
  /** The device was confirmed off. Closes resources and switches to disconnected. */
  stop: () => void
}

export function setState(s: Session, st: Omit<DeviceStatus, 'type'>): void {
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
      // A closed screen
    }
  }
}

/** The angle that turns an iOS image upright. An image that arrives in landscape is already upright. */
function turnOf(s: Session): DeviceStatus['turn'] {
  if (s.platform !== 'ios') return undefined
  if (s.orientation === 'portrait_upside_down') return 180
  if (s.size && s.size.width > s.size.height) return undefined
  return s.orientation === 'landscape_left' ? 90 : s.orientation === 'landscape_right' ? -90 : undefined
}
