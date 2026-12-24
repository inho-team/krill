import type { ClientMessage, ServerMessage } from '@pitter/protocol'
import { RequestFailed, type Failure } from './api'

/** 서버와의 연결 상태. 끊긴 이유는 다시 붙는 동안에도 남긴다. */
export type Phase =
  { kind: 'connecting' } | { kind: 'connected' } | { kind: 'offline'; reason: Exclude<Failure, 'revoked'> }

/** React Native의 WebSocket에서 쓰는 만큼. */
export type Socket = {
  onopen: (() => void) | null
  onmessage: ((e: { data?: unknown }) => void) | null
  onclose: ((e: { code?: number }) => void) | null
  onerror: ((e: unknown) => void) | null
  send(data: string): void
  close(): void
}

export type LinkDeps = {
  /** 등록과 버전을 확인한다. 실패하면 RequestFailed를 던진다. */
  check(): Promise<void>
  socket(): Socket
}

export type LinkEvents = {
  phase(p: Phase): void
  /** 새 연결이 열렸다. 곧 목록이 처음부터 온다. */
  opened(): void
  message(m: ServerMessage): void
  revoked(): void
}

const FIRST_RETRY_MS = 250
const MAX_RETRY_MS = 5000
const PROBE_MS = 30_000
const OPEN_TIMEOUT_MS = 10_000
/** 서버가 기기 등록을 해제하며 닫는 코드. */
const REVOKED = 4401

/**
 * 서버와의 연결 하나. 끊기면 간격을 늘려 가며 다시 붙는다.
 * 앱이 뒤로 가면 stop, 앞으로 오면 start를 부른다. 목록은 지우지 않는다.
 */
export class ServerLink {
  private socket: Socket | undefined
  private open = false
  private retry = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  /** 연결을 새로 시도할 때마다 오른다. 늦게 끝난 옛 시도를 버린다. */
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

  /** 기다리지 않고 지금 다시 붙는다. */
  retryNow(): void {
    this.running = true
    this.retry = 0
    // 저절로 다시 붙을 때는 끊긴 상태를 그대로 보인다. 문구가 몇 초마다 바뀌지 않게 한다.
    this.on.phase({ kind: 'connecting' })
    void this.connect()
  }

  /** 연결이 열려 있을 때만 보낸다. 끊긴 동안의 것을 모아 두었다가 보내지 않는다. */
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

  /** 닫힘 이벤트 없이 끊긴 망(와이파이 전환)을 알아챈다. */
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
