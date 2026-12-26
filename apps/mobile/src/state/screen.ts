import { SCREEN_CLOSE, ScreenStatus, type HostSummary, type ScreenInput } from '@pitter/protocol'
import type { FromPage, PageLost, ToPage } from '../screen/bridge'

/** Only live is normal: an image from the current connection was drawn and the server also said live. */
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
  /** View only (control is not allowed on that computer). */
  viewOnly: boolean
  /** Fingers and the keyboard go to that computer. */
  control: boolean
  zoomed: boolean
}

/** The part of React Native's WebSocket we use. Images arrive as ArrayBuffer. */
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
  /** Frame bytes to base64. */
  encode(b: ArrayBuffer): string
  /** Whether the computer list says this screen can be viewed now. */
  canWatch(): boolean
}

/** Reconnect intervals (ms). After the last one, it repeats. */
const RETRY_DELAYS = [500, 1000, 2000, 5000]
/** Stop after the decoder breaks this many times without an image. */
const MAX_DECODE_FAILURES = 3
/** This phone's registration was removed. */
const REVOKED = 4401

export const canWatchScreen = (h: HostSummary | undefined): boolean =>
  h?.daemon?.state === 'connected' && h.daemon.screen?.enabled === true

const FIRST: ScreenView = { state: 'starting', viewOnly: false, control: false, zoomed: false }

/**
 * The connection to one computer screen. The app holds the connection; the screen page decodes and draws the images.
 * Call start when the screen is visible and stop when it is covered. After a disconnect, it reconnects with growing intervals.
 */
export class ScreenSession {
  view: ScreenView = FIRST
  private listeners = new Set<() => void>()
  private socket: ScreenSocket | undefined
  private running = false
  private pageReady = false
  private status: ScreenStatus | undefined
  /** Whether, on this connection, an image was drawn since it last stopped being live. */
  private drawn = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private retries = 0
  private decodeFailures = 0
  /** A reconnect was already tried after a close (4403·4404). Cleared when an image appears. */
  private closeRetried = false

  constructor(private deps: ScreenDeps) {}

  /** When the registration or computer list changes, swap in the current one. An open connection is left alone. */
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

  /** The screen is covered or left. Release anything pressed and disconnect. */
  stop(): void {
    this.running = false
    this.drop()
  }

  /** The person pressed reopen. */
  reopen(): void {
    this.closeRetried = true
    this.retries = 0
    this.decodeFailures = 0
    this.drop()
    this.set({ state: 'starting' })
    if (this.running && this.pageReady) this.connect()
  }

  /** Input from the keyboard and shortcut buttons. Sent only when control is possible. */
  send(inputs: ScreenInput[]): void {
    if (!this.view.control) return
    for (const input of inputs) this.socket?.send(JSON.stringify(input))
  }

  fromPage(m: FromPage): void {
    switch (m.type) {
      case 'ready':
        // If the page reloaded, the decoder is empty. Receive again from the start.
        this.pageReady = true
        this.drop()
        if (!m.h264) return this.set({ state: 'unsupported' })
        if (this.running) this.connect()
        return
      case 'send':
        // The received frame count is sent only after this connection has opened (receiving a state means it has), and finger input only when control is possible.
        // A late frame count from the previous connection would otherwise be written to a socket that is not open yet.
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
    // The screen has stalled. Images received before that do not count even if they appear late.
    if (next.data.state !== before?.state && (before?.state === 'live' || next.data.state === 'error')) {
      this.drawn = false
      this.deps.toPage({ type: 'stale' })
    }
    this.status = next.data
    this.deps.toPage({ type: 'status', status: next.data })
    this.update()
  }

  /** Decided again whenever either the state or the image changes. */
  private update(): void {
    const live = this.drawn && this.status?.state === 'live'
    const control = live && this.status?.canControl !== false
    const state: ScreenState = live
      ? 'live'
      : this.status?.state === 'error'
        ? (this.status.code ?? 'helper_failed')
        : // While reconnecting, leave it as is until an image appears.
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
      // The summary and the close come over different connections, so their order can flip. If the summary already says it can be viewed, reconnect just once.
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

  /** Releases everything pressed the moment control becomes impossible. */
  private allow(on: boolean): void {
    if (this.view.control && !on) this.socket?.send(JSON.stringify({ type: 'release' } satisfies ScreenInput))
    if (this.view.control !== on) this.deps.toPage({ type: 'allow', on })
  }

  /** Drops the current connection. Releases anything pressed before closing. */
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
