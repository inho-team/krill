import { SCREEN_CLOSE, ScreenStatus, type HostSummary, type ScreenInput } from '@pitter/protocol'
import type { FromPage, PageLost, ToPage } from '../screen/bridge'

/** live만 정상이다: 지금 연결의 그림을 그렸고 서버도 live라고 했다. */
export type ScreenState =
  | 'starting'
  | 'live'
  | 'reconnecting'
  | 'disabled'
  | 'unavailable'
  | 'disconnected'
  | 'decode_failed'
  | 'unsupported'
  | NonNullable<ScreenStatus['code']>

export type ScreenView = {
  state: ScreenState
  /** 볼 수만 있다(그 컴퓨터에서 조작을 허용하지 않았다). */
  viewOnly: boolean
  /** 손가락과 자판이 그 컴퓨터로 간다. */
  control: boolean
  zoomed: boolean
}

/** React Native의 WebSocket에서 쓰는 만큼. 그림은 ArrayBuffer로 받는다. */
export type ScreenSocket = {
  binaryType: string
  onopen?: (() => void) | null
  onmessage: ((e: { data?: unknown }) => void) | null
  onclose: ((e: { code?: number }) => void) | null
  onerror: ((e: unknown) => void) | null
  send(data: string): void
  close(): void
}

export type ScreenDeps = {
  socket(): ScreenSocket
  toPage(m: ToPage): void
  /** 프레임 바이트를 base64로. */
  encode(b: ArrayBuffer): string
  /** 컴퓨터 목록이 지금 이 화면을 볼 수 있다고 하는지. */
  canWatch(): boolean
}

/** 다시 연결하는 간격(ms). 다 쓰면 마지막 간격을 되풀이한다. */
const RETRY_DELAYS = [500, 1000, 2000, 5000]
/** 그림 없이 디코더가 이만큼 망가지면 멈춘다. */
const MAX_DECODE_FAILURES = 3
/** 이 폰의 등록이 풀렸다. */
const REVOKED = 4401

export const canWatchScreen = (h: HostSummary | undefined): boolean =>
  h?.daemon?.state === 'connected' && h.daemon.screen?.enabled === true

const FIRST: ScreenView = { state: 'starting', viewOnly: false, control: false, zoomed: false }

/**
 * 컴퓨터 화면 하나의 연결. 연결은 앱이 쥐고, 그림을 풀어 그리는 일은 화면 페이지가 한다.
 * 화면이 보일 때 start, 가려지면 stop을 부른다. 끊기면 간격을 늘려 가며 다시 붙는다.
 */
export class ScreenSession {
  view: ScreenView = FIRST
  private listeners = new Set<() => void>()
  private socket: ScreenSocket | undefined
  private running = false
  private pageReady = false
  private status: ScreenStatus | undefined
  /** 이 연결에서, 마지막으로 live가 아니게 된 뒤 그림을 그렸는지. */
  private drawn = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private retries = 0
  private decodeFailures = 0
  /** 닫기(4403·4404) 뒤에 이미 다시 붙어 본 상태. 그림이 나오면 풀린다. */
  private closeRetried = false

  constructor(private deps: ScreenDeps) {}

  /** 등록이나 컴퓨터 목록이 바뀌면 지금 것으로 바꿔 끼운다. 열린 연결은 그대로 둔다. */
  use(deps: ScreenDeps): void {
    this.deps = deps
  }

  subscribe = (run: () => void) => {
    this.listeners.add(run)
    return () => void this.listeners.delete(run)
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.retries = 0
    this.decodeFailures = 0
    if (this.view.state !== 'unsupported') this.set({ state: 'starting' })
    if (this.pageReady) this.connect()
  }

  /** 가려지거나 화면을 떠난다. 눌린 것을 떼고 끊는다. */
  stop(): void {
    this.running = false
    this.drop()
  }

  /** 사람이 다시 열기를 눌렀다. */
  reopen(): void {
    this.closeRetried = true
    this.retries = 0
    this.decodeFailures = 0
    this.drop()
    this.set({ state: 'starting' })
    if (this.running && this.pageReady) this.connect()
  }

  /** 자판과 단축키 단추의 입력. 조작할 수 있을 때만 나간다. */
  send(inputs: ScreenInput[]): void {
    if (!this.view.control) return
    for (const input of inputs) this.socket?.send(JSON.stringify(input))
  }

  fromPage(m: FromPage): void {
    switch (m.type) {
      case 'ready':
        // 페이지가 다시 떴으면 디코더가 비었다. 처음부터 다시 받는다.
        this.pageReady = true
        this.drop()
        if (!m.h264) return this.set({ state: 'unsupported' })
        if (this.running) this.connect()
        return
      case 'send':
        // 받은 프레임 수는 이 연결이 열린 뒤에(상태를 받으면 열렸다), 손가락 입력은 조작할 수 있을 때만 보낸다.
        // 앞 연결의 프레임 수가 늦게 오면 아직 열리지 않은 소켓에 쓰게 된다.
        if (m.input.type === 'ack' ? this.status : this.view.control) this.socket?.send(JSON.stringify(m.input))
        return
      case 'drawn':
        this.retries = 0
        this.decodeFailures = 0
        this.closeRetried = false
        if (this.drawn) return
        this.drawn = true
        return this.update()
      case 'lost':
        return this.lost(m.why)
      case 'zoom':
        return this.set({ zoomed: m.on })
    }
  }

  private connect(): void {
    this.drop()
    const socket = this.deps.socket()
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    this.deps.toPage({ type: 'open' })
    socket.onmessage = (e) => {
      if (this.socket !== socket) return
      if (typeof e.data === 'string') return this.heard(e.data)
      if (e.data instanceof ArrayBuffer) this.deps.toPage({ type: 'frame', data: this.deps.encode(e.data) })
    }
    socket.onerror = () => undefined
    socket.onclose = (e) => {
      if (this.socket === socket) this.lost({ code: e.code ?? 1006 })
    }
  }

  private heard(text: string): void {
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      return
    }
    const next = ScreenStatus.safeParse(raw)
    if (!next.success) return
    const before = this.status
    // 화면이 멈췄다. 그 전에 받은 그림은 늦게 나와도 세지 않는다.
    if (next.data.state !== before?.state && (before?.state === 'live' || next.data.state === 'error')) {
      this.drawn = false
      this.deps.toPage({ type: 'stale' })
    }
    this.status = next.data
    this.deps.toPage({ type: 'status', status: next.data })
    this.update()
  }

  /** 상태와 그림 중 하나가 바뀔 때마다 다시 정한다. */
  private update(): void {
    const live = this.drawn && this.status?.state === 'live'
    const control = live && this.status?.canControl !== false
    const state: ScreenState = live
      ? 'live'
      : this.status?.state === 'error'
        ? (this.status.code ?? 'helper_failed')
        : // 다시 연결하는 중이면 그림이 나올 때까지 그대로 둔다.
          this.view.state === 'reconnecting'
          ? 'reconnecting'
          : 'starting'
    this.allow(control)
    this.set({ state, viewOnly: live && !control, control })
  }

  private lost(why: PageLost | { code: number }): void {
    this.drop()
    const code = typeof why === 'object' ? why.code : undefined
    if (code === SCREEN_CLOSE.disabled || code === SCREEN_CLOSE.unavailable) {
      // 요약과 닫기는 다른 연결로 와서 순서가 뒤바뀔 수 있다. 요약이 이미 볼 수 있다고 하면 한 번만 다시 붙는다.
      if (!this.closeRetried && this.deps.canWatch()) {
        this.closeRetried = true
        this.set({ state: 'starting' })
        return this.later(0)
      }
      return this.set({ state: code === SCREEN_CLOSE.disabled ? 'disabled' : 'unavailable' })
    }
    if (code === REVOKED) return this.set({ state: 'disconnected' })
    if (why === 'decode_failed' && ++this.decodeFailures >= MAX_DECODE_FAILURES)
      return this.set({ state: 'decode_failed' })
    this.set({ state: 'reconnecting' })
    this.later(RETRY_DELAYS[Math.min(this.retries++, RETRY_DELAYS.length - 1)]!)
  }

  private later(ms: number): void {
    this.timer = setTimeout(() => {
      if (this.running && this.pageReady) this.connect()
    }, ms)
  }

  /** 조작할 수 없게 되는 순간 눌린 것을 모두 뗀다. */
  private allow(on: boolean): void {
    if (this.view.control && !on) this.socket?.send(JSON.stringify({ type: 'release' } satisfies ScreenInput))
    if (this.view.control !== on) this.deps.toPage({ type: 'allow', on })
  }

  /** 지금 연결을 버린다. 눌린 것을 뗀 뒤에 닫는다. */
  private drop(): void {
    clearTimeout(this.timer)
    this.allow(false)
    const socket = this.socket
    this.socket = undefined
    this.status = undefined
    this.drawn = false
    if (socket) {
      socket.onmessage = socket.onclose = null
      socket.close()
      this.deps.toPage({ type: 'close' })
    }
    this.set({ viewOnly: false, control: false })
  }

  private set(next: Partial<ScreenView>): void {
    const view = { ...this.view, ...next }
    const same = (Object.keys(view) as (keyof ScreenView)[]).every((k) => view[k] === this.view[k])
    if (same) return
    this.view = view
    for (const run of this.listeners) run()
  }
}
