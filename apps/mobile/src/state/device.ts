import { serverText } from '../i18n/server-text'
import { DeviceStatus, type DeviceInput } from '@pitter/protocol'
import type { FromPage, ToPage } from '../device/bridge'
import type { ScreenSocket } from './screen'

/** Only live is normal: the server said live and an image from the current connection was drawn. */
export type DeviceState = 'starting' | 'live' | 'reconnecting' | 'disconnected' | 'error' | 'unsupported'

export type DeviceView = {
  state: DeviceState
  /** The code and description from the server when error. */
  code?: string | undefined
  message?: string | undefined
  /** A notice to show briefly (bad_input, input_failed). */
  notice?: string | undefined
}

export type DeviceDeps = {
  /** Opens a device screen session (REST). Returns the session id. */
  open(): Promise<string>
  socket(session: string): ScreenSocket
  toPage(m: ToPage): void
  encode(b: ArrayBuffer): string
  /** Android screens can be viewed only if H.264 can be decoded. */
  needsH264: boolean
}

const RETRY_DELAYS = [500, 1000, 2000, 5000]
/** This phone's registration was removed. */
const REVOKED = 4401

/**
 * The connection to one simulator or emulator screen. The app holds the connection; the screen page decodes and draws the images.
 * Call start when the screen is visible and stop when it is covered. After a disconnect, it opens the session again and reattaches.
 */
export class DeviceSession {
  view: DeviceView = { state: 'starting' }
  private listeners = new Set<() => void>()
  private socket: ScreenSocket | undefined
  private running = false
  private pageReady = false
  private canDecode = true
  private status: DeviceStatus | undefined
  private drawn = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private retries = 0
  /** A marker for dropping an open that finishes late. */
  private turn = 0

  constructor(private deps: DeviceDeps) {}

  use(deps: DeviceDeps): void {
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
    if (this.pageReady) this.connect()
  }

  stop(): void {
    this.running = false
    this.drop()
  }

  /** The person pressed reopen. */
  reopen(): void {
    this.retries = 0
    if (this.running && this.pageReady) this.connect()
  }

  /** Input from buttons and the keyboard. Sent only while the screen is live. */
  send(inputs: DeviceInput[]): void {
    if (this.view.state !== 'live') return
    for (const input of inputs) this.socket?.send(JSON.stringify(input))
  }

  fromPage(m: FromPage): void {
    switch (m.type) {
      case 'ready':
        // If the page reloaded, the decoder is empty. Receive again from the start.
        this.pageReady = true
        this.canDecode = m.h264
        if (this.running) this.connect()
        return
      case 'send':
        // A video request is sent even before an image appears. The image comes only because of it.
        if (m.input.type === 'video') return this.socket?.send(JSON.stringify(m.input))
        return this.send([m.input])
      case 'drawn':
        this.drawn = true
        this.retries = 0
        return this.update()
      case 'status':
        this.status = m.status
        return this.update()
      case 'notice':
        return this.set({ notice: m.code })
    }
  }

  private connect(): void {
    this.drop()
    if (this.deps.needsH264 && !this.canDecode) return this.set({ state: 'unsupported' })
    const mine = ++this.turn
    this.set({ state: this.view.state === 'reconnecting' ? 'reconnecting' : 'starting', code: undefined })
    this.deps.open().then(
      (session) => {
        if (mine !== this.turn || !this.running) return
        const socket = this.deps.socket(session)
        socket.binaryType = 'arraybuffer'
        this.socket = socket
        this.deps.toPage({ type: 'open', ...(this.deps.needsH264 ? {} : { jpeg: true }) })
        socket.onmessage = (e) => {
          if (this.socket !== socket) return
          if (typeof e.data === 'string') return this.heard(e.data)
          if (e.data instanceof ArrayBuffer) this.deps.toPage({ type: 'frame', data: this.deps.encode(e.data) })
        }
        socket.onerror = () => undefined
        socket.onclose = (e) => {
          if (this.socket === socket) this.lost(e.code ?? 1006)
        }
      },
      (e: unknown) => {
        if (mine !== this.turn || !this.running) return
        // The device could not be booted, or that computer is out of reach. Let the person reopen it.
        this.set({ state: 'error', code: 'open_failed', message: e instanceof Error ? e.message : undefined })
      },
    )
  }

  private heard(text: string): void {
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      return
    }
    const next = DeviceStatus.safeParse(raw)
    // The state comes back through the page, so that it also covers the page failing to decode the image.
    if (next.success) this.deps.toPage({ type: 'status', status: next.data })
  }

  private update(): void {
    const s = this.status
    if (!s) return
    const live = s.state === 'live' && this.drawn
    this.deps.toPage({ type: 'allow', on: live })
    if (live) return this.set({ state: 'live', code: undefined, message: undefined })
    if (s.state === 'error') return this.set({ state: 'error', code: s.code, message: serverText(s.message) })
    if (s.state === 'live') return
    this.set({ state: s.state, code: undefined, message: undefined })
  }

  private lost(code: number): void {
    this.drop()
    if (code === REVOKED) return this.set({ state: 'disconnected' })
    this.set({ state: 'reconnecting' })
    this.timer = setTimeout(
      () => {
        if (this.running && this.pageReady) this.connect()
      },
      RETRY_DELAYS[Math.min(this.retries++, RETRY_DELAYS.length - 1)],
    )
  }

  private drop(): void {
    clearTimeout(this.timer)
    this.turn++
    const socket = this.socket
    this.socket = undefined
    this.status = undefined
    this.drawn = false
    if (socket) {
      socket.onmessage = socket.onclose = null
      socket.close()
      this.deps.toPage({ type: 'close' })
    }
  }

  private set(next: Partial<DeviceView>): void {
    const view = { ...this.view, ...next }
    const same = (Object.keys(view) as (keyof DeviceView)[]).every((k) => view[k] === this.view[k])
    if (same) return
    this.view = view
    for (const run of this.listeners) run()
  }
}

const TEXT_MAX = 300

/**
 * Compares the text field's previous and current text to build the input for the device.
 * While Hangul is being composed the previous character changes, so delete from the first difference and write again. A newline is enter.
 */
export function deviceTyped(before: string, after: string): DeviceInput[] {
  const a = Array.from(before)
  const b = Array.from(after)
  let same = 0
  while (same < a.length && same < b.length && a[same] === b[same]) same++
  const out: DeviceInput[] = []
  for (let i = same; i < a.length; i++) out.push({ type: 'key', key: 'backspace' })
  let text = ''
  const flush = () => {
    if (text) out.push({ type: 'text', text })
    text = ''
  }
  for (const ch of b.slice(same)) {
    if (ch === '\n') {
      flush()
      out.push({ type: 'key', key: 'enter' })
    } else {
      if (text.length + ch.length > TEXT_MAX) flush()
      text += ch
    }
  }
  flush()
  return out
}
