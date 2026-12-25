import type { OrcaConnection, OrcaTunnel, ScrcpySession } from '@pitter/orca-client'
import type { DeviceFrameKind, DeviceStatus } from '@pitter/protocol'
import type WebSocket from 'ws'
import type { DeviceAdb, OrcaDeps } from '../orca/orca-deps.js'
import type { Platform } from './device-errors.js'

export type DeviceViewer = {
  status(s: DeviceStatus): void
  frame(b: Uint8Array): void
  bufferedAmount(): number
}

export type Frame = { kind: DeviceFrameKind; bytes: Uint8Array }

export type ViewerQueue = {
  v: DeviceViewer
  queue: Frame[]
  /** H.264: 넘쳐서 다음 키프레임까지 delta를 버리는 중. */
  dropping: boolean
  timer: ReturnType<typeof setTimeout> | undefined
}

/** 세션이 다음 시작 전에 정리할 자원. */
type Closer = () => void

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
  android: { serial: string; adb: DeviceAdb; scrcpy: ScrcpySession } | undefined
  rotation: number
  closed: boolean
  idleTimer: ReturnType<typeof setTimeout> | undefined
  retryTimer: ReturnType<typeof setTimeout> | undefined
  limitTimer: ReturnType<typeof setTimeout> | undefined
  // 새 화면에 바로 줄 프레임
  lastJpeg: Frame | undefined
  /** 마지막 JPEG를 받은 시각(iOS 감시용). */
  lastJpegAt: number
  config: Frame | undefined
  /** 마지막 키프레임과 그 뒤 delta들. */
  gop: Frame[]
  /** gop가 한도를 넘어 delta가 빠졌다(새 화면은 다음 키프레임까지 기다린다). */
  gopBroken: boolean
  /** 입력을 못 보낸다고 이미 알린 상태(같은 상태에서는 한 번만 알린다). */
  inputWarned: DeviceStatus | undefined
  /** 마지막으로 본 화면 크기(iOS는 JPEG에서). live로 바꿀 때 함께 알린다. */
  size: { width: number; height: number } | undefined
  /** iOS 입력 차례. 글자(orca RPC)는 느리고 키·터치(WS)는 빨라서, 앞 입력이 끝난 뒤에 다음 입력을 보낸다. */
  inputChain: Promise<void>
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
  s.state = { type: 'status', ...st }
  for (const q of s.viewers) {
    try {
      q.v.status(s.state)
    } catch {
      // 닫힌 화면
    }
  }
}
