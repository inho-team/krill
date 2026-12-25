import type { OrcaConnection, OrcaEmuOrientation, OrcaTunnel, ScrcpySession } from '@pitter/orca-client'
import type { DeviceFrameKind, DeviceInput, DeviceStatus } from '@pitter/protocol'
import type WebSocket from 'ws'
import type { DeviceAdb, OrcaDeps } from '../orca/orca-deps.js'
import type { Platform } from './device-errors.js'

export type DeviceViewer = {
  status(s: DeviceStatus): void
  frame(b: Uint8Array): void
  /** 기기에서 복사한 글. */
  copied?(text: string): void
  bufferedAmount(): number
  /**
   * iOS 화면을 H.264로 받을 줄 안다고 알린 화면(풀지 못하면 JPEG를 달라고 한다).
   * 알리지 않은 화면은 JPEG만 그리던 앱(v0.5.0까지의 폰)이다.
   */
  h264?: boolean
}

export type Frame = { kind: DeviceFrameKind; bytes: Uint8Array }

export type ViewerQueue = {
  v: DeviceViewer
  queue: Frame[]
  /** H.264: 넘쳐서 다음 키프레임까지 delta를 버리는 중. */
  dropping: boolean
  /** H.264를 받지 못해 JPEG를 받는 화면. */
  jpeg: boolean
  /** 키프레임을 다시 달라고 한 때(ms). */
  asks: number[]
  timer: ReturnType<typeof setTimeout> | undefined
}

/** 세션이 다음 시작 전에 정리할 자원. */
export type Closer = () => void

/**
 * iOS 화면의 영상. H.264로 받고, 안 되면 JPEG로 받는다. JPEG만 그리는 화면이 있으면 둘 다 받는다.
 * h264·jpeg는 그 연결을 닫는 함수다(여는 중이거나 열려 있을 때만 있다).
 */
export type IosVideo = {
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
  log: (line: string) => void
  /** 받을 영상이 없다. DeviceStart의 lost와 같다. */
  lost: () => void
  /** 이 화면이 밀려 조각을 버렸다. */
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

/** 시작이 도중에 버려졌을 때(정리·닫기가 먼저 왔다). 상태를 바꾸지 않는다. */
export class Stale extends Error {}

export type DeviceServiceOptions = {
  deps: Pick<OrcaDeps, 'openTunnel' | 'emulator' | 'adb' | 'startScrcpy'>
  connection: (hostId: string) => OrcaConnection
  log: (line: string) => void
  /** scrcpy-server jar 경로. 묶은 데스크톱 앱이 자원 폴더 경로를 넘긴다. 없으면 orca-client 기본(vendor). */
  scrcpyJarPath?: string
}

/** 세션을 여는 한 번의 시도. iOS·Android 시작이 함께 쓴다. */
export type DeviceStart = {
  s: Session
  /** 이 시도의 세대. s.gen과 다르면 이미 버려졌다. */
  gen: number
  conn: OrcaConnection
  tunnel: OrcaTunnel
  /** await 뒤에 부른다. 그 사이 정리됐으면 방금 만든 것을 닫고 그만둔다. */
  keep: <T>(thing: T, close: (t: T) => void) => T
  opts: DeviceServiceOptions
  /** 스트림이 끝났다. 다시 붙을지는 DeviceService가 정한다. */
  lost: () => void
  /** 기기가 꺼진 것을 확인했다. 자원을 닫고 disconnected로 바꾼다. */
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
      // 닫힌 화면
    }
  }
}

/** iOS 그림을 바로 세울 각도. 가로로 온 그림은 이미 서 있다. */
function turnOf(s: Session): DeviceStatus['turn'] {
  if (s.platform !== 'ios') return undefined
  if (s.orientation === 'portrait_upside_down') return 180
  if (s.size && s.size.width > s.size.height) return undefined
  return s.orientation === 'landscape_left' ? 90 : s.orientation === 'landscape_right' ? -90 : undefined
}
