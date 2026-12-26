import { DaemonFailure, type WindowsShell, type PosixProfile } from '@pitter/protocol'
import { EventEmitter } from 'node:events'
import { CLOSE, FromDaemon, type ScreenInfo, type Session, type ToDaemon } from '@pitter/daemon/protocol'
import type { TerminalEnd, TerminalSnapshot } from '@pitter/orca-client'
import WebSocket from 'ws'

export type RelaySnapshot = TerminalSnapshot & { gap?: boolean; answered?: boolean }

export type DaemonStreamSink = {
  onSnapshot(s: RelaySnapshot): void
  onData(data: string): void
  onResize(r: { mode: string; cols: number; rows: number }): void
  onEnd(why: TerminalEnd): void
}

export type DaemonConnectionOptions = {
  address: string
  port: number
  token: string
  backoffMs?: number[]
  /** 데몬은 15초마다 ping을 보낸다. 이만큼 조용하면 끊긴 것으로 본다(맥북 절전, 망 전환). */
  silenceMs?: number
  /** 저장해 둔 값. 서버를 막 켜서 hello를 받기 전에도 맞게 보내려는 것이다. */
  terminals?: boolean
  log(line: string): void
}

/** A daemon request that failed. toApiError passes the reason on to the screens. */
export class DaemonRequestFailed extends Error {
  constructor(
    readonly failure: DaemonFailure,
    message: string,
  ) {
    super(message)
  }
}

type Request = { ok(s: Session | undefined): void; fail(e: Error): void }
type Ask<T = ToDaemon> = T extends { reqId: string } ? Omit<T, 'reqId'> : never

const BACKOFF_MS = [1000, 2000, 5000, 10_000]
const SILENCE_MS = 35_000
const REQUEST_MS = 20_000
const UNREACHABLE = 'Pitter 데몬에 연결할 수 없다'

/**
 * 파일서버의 Pitter 데몬 하나와의 연결. 끊기면 스스로 다시 붙고, 보던 터미널은 새 스냅샷으로 이어진다.
 * 'state'는 연결 상태, 'sessions'는 터미널 목록이 바뀔 때 낸다.
 */
export class DaemonConnection extends EventEmitter<{ state: []; sessions: [] }> {
  state: 'connecting' | 'connected' | 'disconnected' = 'connecting'
  reason: 'unreachable' | 'unauthorized' | undefined
  posixShells: string[] = []
  supportsWslDistro = false
  windowsShells: WindowsShell[] = []
  platform: string | undefined
  /** 데몬의 버전. 원격으로 업데이트할 수 없는 데몬은 알리지 않는다. */
  app: string | undefined
  /** 지금 도는 데몬 파일의 번호(buildOf). 번호를 넣기 전 버전이면 없다. */
  build: number | undefined
  /** 끊겨도 마지막 목록을 유지한다. */
  sessions: Session[] = []
  /** false면 화면만 맡는 데몬이다. hello가 알려 주기 전에는 저장해 둔 값을 쓴다. */
  terminals: boolean
  /** 화면 모듈이 없으면 undefined. 끊겨도 마지막 값을 유지한다. */
  screen: ScreenInfo | undefined
  private ws: WebSocket | undefined
  private running = false
  private failures = 0
  private nextId = 1
  private retry: NodeJS.Timeout | undefined
  private readonly requests = new Map<string, Request>()
  private readonly streams = new Map<string, DaemonStreamSink>()
  /** 붙기를 요청하고 첫 스냅샷을 기다리는 터미널. 그 전에 오는 것은 옛 구독의 출력이다. */
  private readonly waiting = new Set<string>()

  constructor(private readonly opts: DaemonConnectionOptions) {
    super()
    this.terminals = opts.terminals ?? true
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.connect()
  }

  stop(): void {
    this.running = false
    clearTimeout(this.retry)
    this.ws?.terminate()
    this.failRequests()
  }

  /** 이 데몬과 연결을 끊었다. 보던 화면에 더 올 것이 없다고 알린다. */
  endStreams(): void {
    const sinks = [...this.streams.values()]
    this.streams.clear()
    for (const sink of sinks) sink.onEnd({ reason: 'end' })
  }

  async create(opts: {
    posix?: PosixProfile
    wslDistro?: string
    windowsShell?: WindowsShell
    cwd: string
    worktreeId?: string
    cols: number
    rows: number
  }): Promise<Session> {
    const session = await this.request({ type: 'create', ...opts })
    if (!session) throw new DaemonRequestFailed('failed', 'Pitter 데몬이 만든 터미널을 알려 주지 않았다')
    return session
  }

  /** 연결이 끊겨 있으면 붙는 대로 스냅샷을 준다. */
  open(id: string, sink: DaemonStreamSink): { close(): void } {
    this.streams.set(id, sink)
    if (this.state === 'connected') this.attach(id)
    return {
      close: () => {
        if (this.streams.get(id) !== sink) return
        this.streams.delete(id)
        this.waiting.delete(id)
        if (this.state === 'connected') this.send({ type: 'detach', id })
      },
    }
  }

  input(id: string, data: string): void {
    if (this.state !== 'connected') throw new DaemonRequestFailed('unreachable', UNREACHABLE)
    this.send({ type: 'input', id, data })
  }

  async resize(id: string, cols: number, rows: number): Promise<void> {
    await this.request({ type: 'resize', id, cols, rows })
  }

  async closeSession(id: string): Promise<void> {
    await this.request({ type: 'close', id })
  }

  private attach(id: string): void {
    this.waiting.add(id)
    this.send({ type: 'attach', id })
  }

  private request(m: Ask): Promise<Session | undefined> {
    if (this.state !== 'connected') return Promise.reject(new DaemonRequestFailed('unreachable', UNREACHABLE))
    const reqId = String(this.nextId++)
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => {
        this.requests.delete(reqId)
        fail(new DaemonRequestFailed('no_reply', 'Pitter 데몬이 답하지 않는다'))
      }, REQUEST_MS)
      const done = () => {
        clearTimeout(timer)
        this.requests.delete(reqId)
      }
      this.requests.set(reqId, { ok: (s) => (done(), ok(s)), fail: (e) => (done(), fail(e)) })
      this.send({ ...m, reqId } as ToDaemon)
    })
  }

  private send(m: ToDaemon): void {
    this.ws?.send(JSON.stringify(m))
  }

  private connect(): void {
    const { address, port, token } = this.opts
    const ws = new WebSocket(`ws://${address}:${port}/v1/ws`, {
      headers: { authorization: `Bearer ${token}` },
      handshakeTimeout: 10_000,
    })
    this.ws = ws
    let refused = false
    let silence: NodeJS.Timeout | undefined
    const heard = () => {
      clearTimeout(silence)
      silence = setTimeout(() => ws.terminate(), this.opts.silenceMs ?? SILENCE_MS)
    }
    ws.on('open', heard)
    ws.on('ping', heard)
    ws.on('unexpected-response', (_req, res) => {
      refused = res.statusCode === 401
      ws.terminate()
    })
    // 이유는 close에서 정한다. 오류 글에는 주소가 들어 있다.
    ws.on('error', () => undefined)
    ws.on('message', (raw) => {
      heard()
      try {
        this.receive(String(raw))
      } catch (e) {
        this.opts.log((e as Error).message)
        ws.terminate()
      }
    })
    ws.on('close', (code) => {
      clearTimeout(silence)
      if (this.running) this.lost(refused || code === CLOSE.revoked)
    })
  }

  private lost(unauthorized: boolean): void {
    this.failRequests()
    this.setState('disconnected', unauthorized ? 'unauthorized' : 'unreachable')
    // 다시 등록하기 전에는 몇 번을 시도해도 거절된다.
    if (unauthorized) return
    const backoff = this.opts.backoffMs ?? BACKOFF_MS
    this.retry = setTimeout(() => this.connect(), backoff[Math.min(this.failures++, backoff.length - 1)])
  }

  private failRequests(): void {
    for (const r of this.requests.values()) r.fail(new DaemonRequestFailed('unreachable', UNREACHABLE))
  }

  private setState(state: DaemonConnection['state'], reason?: DaemonConnection['reason']): void {
    if (this.state === state && this.reason === reason) return
    this.state = state
    this.reason = reason
    this.emit('state')
  }

  private receive(text: string): void {
    const raw = JSON.parse(text) as { type?: unknown }
    const parsed = FromDaemon.safeParse(raw)
    if (!parsed.success) throw new Error(`Pitter 데몬이 모르는 메시지를 보냈다: ${String(raw.type).slice(0, 40)}`)
    const m = parsed.data
    switch (m.type) {
      case 'hello':
        this.failures = 0
        this.posixShells = m.posixShells ?? []
        this.supportsWslDistro = m.supportsWslDistro ?? false
        this.windowsShells = m.windowsShells ?? []
        this.platform = m.platform
        this.app = m.app
        this.build = m.build
        this.terminals = m.terminals !== false
        this.screen = m.screen
        this.sessions = m.sessions
        this.setState('connected')
        this.emit('sessions')
        for (const id of this.streams.keys()) this.attach(id)
        return
      case 'sessions':
        this.sessions = m.sessions
        this.emit('sessions')
        return
      case 'screen':
        if (JSON.stringify(this.screen) === JSON.stringify(m.screen)) return
        this.screen = m.screen
        this.emit('state')
        return
      case 'reply': {
        const r = this.requests.get(m.reqId)
        const made = m.session
        // 목록보다 답이 먼저 올 수 있다. 만든 터미널을 바로 쓸 수 있게 목록에 넣는다.
        if (made && !this.sessions.some((s) => s.id === made.id)) {
          this.sessions = [...this.sessions, made]
          this.emit('sessions')
        }
        if (m.ok) r?.ok(m.session)
        else {
          // Daemons from before the reason was added send only a message.
          const failure = DaemonFailure.safeParse(m.failure).data ?? 'failed'
          r?.fail(new DaemonRequestFailed(failure, m.message ?? '알 수 없는 오류'))
        }
        return
      }
      case 'snapshot': {
        const { serialized, cols, rows, gap } = m
        this.waiting.delete(m.id)
        this.streams.get(m.id)?.onSnapshot({ serialized, cols, rows, gap, answered: true })
        return
      }
      case 'data':
        if (!this.waiting.has(m.id)) this.streams.get(m.id)?.onData(m.data)
        return
      case 'resized':
        if (!this.waiting.has(m.id)) this.streams.get(m.id)?.onResize({ mode: 'krill', cols: m.cols, rows: m.rows })
        return
      case 'exit':
      case 'gone': {
        const sink = this.streams.get(m.id)
        this.streams.delete(m.id)
        this.waiting.delete(m.id)
        sink?.onEnd({ reason: 'end' })
      }
    }
  }
}
