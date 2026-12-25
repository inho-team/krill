import { DeviceStatus, type DeviceInput } from '@pitter/protocol'
import type { FromPage, ToPage } from '../device/bridge'
import type { ScreenSocket } from './screen'

/** live만 정상이다: 서버가 live라고 했고 지금 연결의 그림을 그렸다. */
export type DeviceState = 'starting' | 'live' | 'reconnecting' | 'disconnected' | 'error' | 'unsupported'

export type DeviceView = {
  state: DeviceState
  /** error일 때 서버가 준 코드와 설명. */
  code?: string | undefined
  message?: string | undefined
  /** 잠깐 보일 알림(bad_input, input_failed). */
  notice?: string | undefined
}

export type DeviceDeps = {
  /** 기기 화면 세션을 연다(REST). 세션 id를 준다. */
  open(): Promise<string>
  socket(session: string): ScreenSocket
  toPage(m: ToPage): void
  encode(b: ArrayBuffer): string
  /** Android 화면은 H.264를 풀 수 있어야 본다. */
  needsH264: boolean
}

const RETRY_DELAYS = [500, 1000, 2000, 5000]
/** 이 폰의 등록이 풀렸다. */
const REVOKED = 4401

/**
 * 시뮬레이터·에뮬레이터 화면 하나의 연결. 연결은 앱이 쥐고, 그림을 풀어 그리는 일은 화면 페이지가 한다.
 * 화면이 보일 때 start, 가려지면 stop을 부른다. 끊기면 세션을 다시 열어 붙는다.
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
  /** 늦게 끝난 열기를 버리는 표. */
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

  /** 사람이 다시 열기를 눌렀다. */
  reopen(): void {
    this.retries = 0
    if (this.running && this.pageReady) this.connect()
  }

  /** 단추와 자판의 입력. 화면이 살아 있을 때만 나간다. */
  send(inputs: DeviceInput[]): void {
    if (this.view.state !== 'live') return
    for (const input of inputs) this.socket?.send(JSON.stringify(input))
  }

  fromPage(m: FromPage): void {
    switch (m.type) {
      case 'ready':
        // 페이지가 다시 떴으면 디코더가 비었다. 처음부터 다시 받는다.
        this.pageReady = true
        this.canDecode = m.h264
        if (this.running) this.connect()
        return
      case 'send':
        // 영상 부탁은 그림이 나오기 전에도 보낸다. 그것이 있어야 그림이 온다.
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
        // 꺼진 기기를 켜지 못했거나 그 컴퓨터에 닿지 않는다. 사람이 다시 열게 한다.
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
    // 상태는 페이지를 거쳐 돌아온다. 페이지가 그림을 풀지 못한 것까지 함께 정한다.
    if (next.success) this.deps.toPage({ type: 'status', status: next.data })
  }

  private update(): void {
    const s = this.status
    if (!s) return
    const live = s.state === 'live' && this.drawn
    this.deps.toPage({ type: 'allow', on: live })
    if (live) return this.set({ state: 'live', code: undefined, message: undefined })
    if (s.state === 'error') return this.set({ state: 'error', code: s.code, message: s.message })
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
 * 글 칸의 앞 글과 지금 글을 견줘 기기에 보낼 입력을 만든다.
 * 한글은 조합하는 동안 앞 글자가 바뀌므로, 달라진 곳부터 지우고 다시 쓴다. 줄바꿈은 enter다.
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
