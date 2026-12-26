import type { ClientMessage, ServerMessage } from '@pitter/protocol'
import { RequestFailed, type Failure } from './api'

/** The state of the connection to the server. The reason for a disconnect is kept while reconnecting. */
export type Phase =
  { kind: 'connecting' } | { kind: 'connected' } | { kind: 'offline'; reason: Exclude<Failure, 'revoked'> }

/** The part of React Native's WebSocket we use. */
export type Socket = {
  onopen: (() => void) | null
  onmessage: ((e: { data?: unknown }) => void) | null
  onclose: ((e: { code?: number }) => void) | null
  onerror: ((e: unknown) => void) | null
  send(data: string): void
  close(): void
}

export type LinkDeps = {
  /** Checks the registration and version. Throws RequestFailed on failure. */
  check(): Promise<void>
  socket(): Socket
}

export type LinkEvents = {
  phase(p: Phase): void
  /** A new connection opened. The lists will soon arrive from scratch. */
  opened(): void
  message(m: ServerMessage): void
  revoked(): void
}

const FIRST_RETRY_MS = 250
const MAX_RETRY_MS = 5000
const PROBE_MS = 30_000
const OPEN_TIMEOUT_MS = 10_000
/** The code the server closes with when it removes the device's registration. */
const REVOKED = 4401

/**
 * One connection to the server. After a disconnect it reconnects with growing intervals.
 * Call stop when the app goes to the background and start when it returns. The lists are not cleared.
 */
export class ServerLink {
  private socket: Socket | undefined
  private open = false
  private retry = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  /** Goes up on every new connection attempt, so an old attempt that finishes late is dropped. */
  private turn = 0
  private running = false

  constructor(
    private readonly deps: LinkDeps,
    private readonly on: LinkEvents,
  ) {}

  start(): void {
    if (this.running) return
    this.retryNow()
  }

  stop(): void {
    this.running = false
    this.drop()
  }

  /** Reconnects now without waiting. */
  retryNow(): void {
    this.running = true
    this.retry = 0
    // When reconnecting by itself, keep showing the disconnected state, so the wording does not change every few seconds.
    this.on.phase({ kind: 'connecting' })
    void this.connect()
  }

  /** Sends only while the connection is open. Nothing is queued while disconnected to be sent later. */
  send(m: ClientMessage): boolean {
    if (!this.open || !this.socket) return false
    this.socket.send(JSON.stringify(m))
    return true
  }

  private drop(): void {
    this.turn++
    this.open = false
    clearTimeout(this.timer)
    const s = this.socket
    this.socket = undefined
    if (!s) return
    s.onopen = s.onmessage = s.onclose = s.onerror = null
    s.close()
  }

  private async connect(): Promise<void> {
    this.drop()
    const turn = this.turn
    try {
      await this.deps.check()
    } catch (e) {
      if (turn === this.turn) this.failed(e)
      return
    }
    if (turn !== this.turn) return
    const s = this.deps.socket()
    this.socket = s
    this.timer = setTimeout(() => this.failed(undefined), OPEN_TIMEOUT_MS)
    s.onopen = () => {
      clearTimeout(this.timer)
      this.retry = 0
      this.open = true
      this.on.opened()
      this.on.phase({ kind: 'connected' })
      this.probe(turn)
    }
    s.onmessage = (e) => {
      if (typeof e.data === 'string') this.on.message(JSON.parse(e.data) as ServerMessage)
    }
    s.onerror = () => undefined
    s.onclose = (e) => (e.code === REVOKED ? this.revoke() : this.failed(undefined))
  }

  /** Notices a network that dropped without a close event (switching Wi-Fi). */
  private probe(turn: number): void {
    this.timer = setTimeout(() => {
      this.deps.check().then(
        () => turn === this.turn && this.probe(turn),
        (e: unknown) => turn === this.turn && this.failed(e),
      )
    }, PROBE_MS)
  }

  private revoke(): void {
    this.stop()
    this.on.revoked()
  }

  private failed(e: unknown): void {
    const reason = e instanceof RequestFailed ? e.reason : 'unreachable'
    if (reason === 'revoked') return this.revoke()
    this.drop()
    this.on.phase({ kind: 'offline', reason })
    this.timer = setTimeout(() => void this.connect(), Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** this.retry++))
  }
}
