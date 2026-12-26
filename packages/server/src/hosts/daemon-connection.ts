import { DaemonFailure, type WindowsShell, type PosixProfile } from '@pitter/protocol'
import { EventEmitter } from 'node:events'
import { CLOSE, FromDaemon, type ScreenInfo, type Session, type ToDaemon } from '@pitter/daemon/protocol'
import type { TerminalEnd, TerminalSnapshot } from '@pitter/orca-client'
import WebSocket from 'ws'
import { DaemonRequestFailed } from '../shared/errors.js'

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
  /** The daemon sends a ping every 15 seconds. This much silence counts as disconnected (Mac asleep, network switch). */
  silenceMs?: number
  /** Saved values. Used to send correctly even right after the server starts, before hello arrives. */
  terminals?: boolean
  log(line: string): void
}

type Request = { ok(s: Session | undefined): void; fail(e: Error): void }
type Ask<T = ToDaemon> = T extends { reqId: string } ? Omit<T, 'reqId'> : never

const BACKOFF_MS = [1000, 2000, 5000, 10_000]
const SILENCE_MS = 35_000
const REQUEST_MS = 20_000
const UNREACHABLE = 'Could not connect to the Pitter daemon'

/**
 * Connection to one Pitter daemon on the Windows host. Reattaches by itself when dropped, and terminals being watched continue from a new snapshot.
 * Emits 'state' for the connection state and 'sessions' when the terminal list changes.
 */
export class DaemonConnection extends EventEmitter<{ state: []; sessions: [] }> {
  state: 'connecting' | 'connected' | 'disconnected' = 'connecting'
  reason: 'unreachable' | 'unauthorized' | undefined
  posixShells: string[] = []
  supportsWslDistro = false
  windowsShells: WindowsShell[] = []
  platform: string | undefined
  /** The daemon's version. Daemons that cannot be updated remotely do not report it. */
  app: string | undefined
  /** Number of the daemon file running now (buildOf). Missing on versions from before the number was added. */
  build: number | undefined
  /** Keeps the last list even when disconnected. */
  sessions: Session[] = []
  /** false means the daemon handles only the screen. Until hello says so, the saved value is used. */
  terminals: boolean
  /** undefined without the screen module. Keeps the last value even when disconnected. */
  screen: ScreenInfo | undefined
  private ws: WebSocket | undefined
  private running = false
  private failures = 0
  private nextId = 1
  private retry: NodeJS.Timeout | undefined
  private readonly requests = new Map<string, Request>()
  private readonly streams = new Map<string, DaemonStreamSink>()
  /** Terminals that asked to attach and wait for the first snapshot. Anything before that is output of the old subscription. */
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

  /** Disconnected from this daemon. Tells watching screens that nothing more will come. */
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
    if (!session) throw new DaemonRequestFailed('failed', 'The Pitter daemon did not report the terminal it created')
    return session
  }

  /** If disconnected, gives a snapshot as soon as it attaches. */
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
        fail(new DaemonRequestFailed('no_reply', 'The Pitter daemon is not answering'))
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
    // The reason is decided at close. The error text contains the address.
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
    // Until it is registered again, every attempt will be refused.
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
    if (!parsed.success) throw new Error(`The Pitter daemon sent an unknown message: ${String(raw.type).slice(0, 40)}`)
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
        // The answer may come before the list. Add the created terminal to the list so it can be used right away.
        if (made && !this.sessions.some((s) => s.id === made.id)) {
          this.sessions = [...this.sessions, made]
          this.emit('sessions')
        }
        if (m.ok) r?.ok(m.session)
        else {
          // Daemons from before the reason was added send only a message.
          const failure = DaemonFailure.safeParse(m.failure).data ?? 'failed'
          r?.fail(new DaemonRequestFailed(failure, m.message ?? 'unknown error'))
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
