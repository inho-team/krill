import type {
  OrcaConnection,
  TerminalEnd,
  TerminalSnapshot,
  TerminalStreamHandle,
  TerminalStreamSink,
} from '@pitter/orca-client'
import type { ServerMessage } from '@pitter/protocol'
import type { OrcaDeps } from './orca-deps.js'

/** 터미널을 보는 화면 하나(WebSocket 연결 하나). */
export type Viewer = { send(message: ServerMessage): void; bufferedAmount(): number }

/** 화면 WS에 밀린 바이트가 이보다 많으면 그 화면을 끊는다(화면이 다시 attach). */
export const SLOW_VIEWER_BYTES = 4 * 1024 * 1024
/** 스냅샷 뒤 출력을 이만큼까지 모아 늦게 온 화면에 준다. 넘으면 다음 attach 때 다시 구독한다. */
export const BACKLOG_BYTES = 2 * 1024 * 1024
/** 화면이 크기를 바꾸고 이만큼 안에 온 스냅샷은 바꾸기 전 크기일 수 있다. */
const SETTLE_MS = 2000

type Entry = {
  hostId: string
  terminalId: string
  viewers: Set<Viewer>
  stream?: TerminalStreamHandle
  opening?: Promise<void>
  snapshot?: RelaySnapshot
  snapshotAt: number
  backlog: string[]
  backlogBytes: number
  overflow: boolean
  /** 구독 세대. 우리가 닫은 옛 구독의 늦은 알림을 걸러 낸다. */
  gen: number
}

/** 데몬 터미널은 유실 여부와, 단말 질의에 서버 쪽이 답한다는 표시를 함께 준다. */
export type RelaySnapshot = TerminalSnapshot & { gap?: boolean; answered?: boolean }

export type RelayOptions = {
  deps: Pick<OrcaDeps, 'openTerminalStream'>
  connection: (hostId: string) => OrcaConnection
  clientId: string
  /** 터미널마다 맡은 곳이 다르면 준다. 없으면 모두 orca로 연다. */
  openStream?: (
    hostId: string,
    terminalId: string,
    size: { cols: number; rows: number },
    sink: TerminalStreamSink & { onSnapshot(s: RelaySnapshot): void },
  ) => Promise<TerminalStreamHandle>
  onStreamEnd?: (hostId: string, why: TerminalEnd) => void
}

const key = (hostId: string, terminalId: string) => `${hostId}\u0000${terminalId}`

function endReason(why: TerminalEnd): string {
  if (why.error) return why.error
  if (why.reason === 'end') return 'end'
  return `closed ${why.code ?? '?'} ${why.reason ?? ''}`.trim()
}

/**
 * orca 터미널 구독 하나를 화면 여럿이 나눠 본다. 늦게 온 화면에는 스냅샷 + 그 뒤 출력을 준다.
 * 마지막 화면이 떠나면 orca 구독을 닫는다.
 */
export class TerminalRelay {
  private readonly entries = new Map<string, Entry>()

  constructor(private readonly opts: RelayOptions) {}

  async attach(viewer: Viewer, hostId: string, terminalId: string, cols: number, rows: number): Promise<void> {
    const k = key(hostId, terminalId)
    let entry = this.entries.get(k)
    // 밀린 출력이 한도를 넘었으면 새 스냅샷을 받으려고 다시 구독한다. 이미 보던 화면은 그대로 이어 받는다.
    if (entry?.overflow) this.reset(entry)
    if (!entry) {
      entry = {
        hostId,
        terminalId,
        viewers: new Set(),
        snapshotAt: 0,
        backlog: [],
        backlogBytes: 0,
        overflow: false,
        gen: 0,
      }
      this.entries.set(k, entry)
    }
    entry.viewers.add(viewer)
    if (entry.snapshot) {
      viewer.send({ v: 1, type: 'terminal.snapshot', hostId, terminalId, ...pickSnapshot(entry.snapshot) })
      for (const data of entry.backlog) viewer.send({ v: 1, type: 'terminal.data', hostId, terminalId, data })
    }
    if (!entry.stream && !entry.opening) entry.opening = this.open(entry, cols, rows)
    await entry.opening
  }

  /** 화면을 지우거나 입력 모드를 초기화한 뒤에는 기존 스냅샷과 이후 출력 모두 무효다. */
  async refresh(hostId: string, terminalId: string, reason: 'resize' | 'buffer' = 'resize'): Promise<void> {
    const k = key(hostId, terminalId)
    const entry = this.entries.get(k)
    if (!entry || (!entry.overflow && reason === 'resize')) return
    const { cols, rows } = entry.snapshot ?? { cols: 80, rows: 24 }
    this.reset(entry)
    entry.opening = this.open(entry, cols, rows)
    const gen = entry.gen
    try {
      await entry.opening
    } catch (e) {
      // 기존 구독을 이미 닫았으므로 각 화면이 재접속하도록 알린다.
      if (entry.gen === gen && this.entries.get(k) === entry) {
        this.entries.delete(k)
        entry.gen++
        for (const viewer of entry.viewers)
          viewer.send({ v: 1, type: 'terminal.ended', hostId, terminalId, reason: 'refresh-failed' })
        entry.viewers.clear()
      }
      throw e
    }
  }

  attached(viewer: Viewer, hostId: string, terminalId: string) {
    return this.entries.get(key(hostId, terminalId))?.viewers.has(viewer) ?? false
  }

  detach(viewer: Viewer, hostId: string, terminalId: string): void {
    const k = key(hostId, terminalId)
    const entry = this.entries.get(k)
    if (!entry) return
    entry.viewers.delete(viewer)
    if (entry.viewers.size === 0) {
      entry.gen++
      entry.stream?.close()
      this.entries.delete(k)
    }
  }

  /** 화면 연결이 끊겼을 때 그 화면이 보던 모든 터미널에서 뺀다. */
  detachAll(viewer: Viewer): void {
    for (const entry of this.entries.values()) {
      if (entry.viewers.has(viewer)) this.detach(viewer, entry.hostId, entry.terminalId)
    }
  }

  private reset(entry: Entry): void {
    entry.gen++
    entry.stream?.close()
    entry.stream = undefined
    entry.opening = undefined
    entry.snapshot = undefined
    entry.backlog = []
    entry.backlogBytes = 0
    entry.overflow = false
  }

  private async open(entry: Entry, cols: number, rows: number): Promise<void> {
    const { hostId, terminalId } = entry
    const k = key(hostId, terminalId)
    const gen = ++entry.gen
    const current = () => entry.gen === gen
    const broadcast = (m: ServerMessage) => {
      for (const v of entry.viewers) {
        if (v.bufferedAmount() > SLOW_VIEWER_BYTES) {
          entry.viewers.delete(v)
          v.send({ v: 1, type: 'terminal.ended', hostId, terminalId, reason: 'slow-client' })
          continue
        }
        v.send(m)
      }
      // 느린 화면을 빼서 아무도 안 보면 detach와 같이 정리한다(구독·밀린 출력이 남지 않게).
      if (entry.viewers.size === 0) {
        entry.gen++
        entry.stream?.close()
        entry.stream = undefined
        if (this.entries.get(k) === entry) this.entries.delete(k)
      }
    }
    try {
      const { deps, connection, clientId } = this.opts
      const openStream: NonNullable<RelayOptions['openStream']> =
        this.opts.openStream ??
        ((h, t, size, sink) => deps.openTerminalStream(connection(h), t, { clientId, ...size }, sink))
      const stream = await openStream(
        hostId,
        terminalId,
        { cols, rows },
        {
          onSnapshot: (s: RelaySnapshot) => {
            if (!current()) return
            entry.snapshot = s
            entry.snapshotAt = Date.now()
            entry.backlog = []
            entry.backlogBytes = 0
            broadcast({ v: 1, type: 'terminal.snapshot', hostId, terminalId, ...pickSnapshot(s) })
          },
          onData: (data) => {
            if (!current()) return
            if (!entry.overflow) {
              entry.backlog.push(data)
              entry.backlogBytes += data.length
              if (entry.backlogBytes > BACKLOG_BYTES) {
                entry.overflow = true
                entry.backlog = []
                entry.backlogBytes = 0
              }
            }
            broadcast({ v: 1, type: 'terminal.data', hostId, terminalId, data })
          },
          onResize: (r) => {
            // 데몬은 크기가 바뀌어도 스냅샷을 새로 주지 않는다. 늦게 붙는 화면은 다시 구독해 새 크기로 받는다.
            if (!current() || r.mode !== 'krill') return
            entry.overflow = true
            entry.backlog = []
            entry.backlogBytes = 0
            // 크기를 바꾼 화면 말고도 보는 화면이 있으면 그 화면은 옛 크기로 그리고 있다.
            // 혼자 보는 화면도 크기를 바꾼 뒤에 옛 크기의 스냅샷을 받았으면 마찬가지다.
            const settled = Date.now() - entry.snapshotAt > SETTLE_MS
            if (entry.viewers.size > 1 || !settled) void this.refresh(hostId, terminalId).catch(() => undefined)
          },
          onEnd: (why) => {
            if (!current()) return
            if (this.entries.get(k) === entry) this.entries.delete(k)
            for (const v of entry.viewers)
              v.send({ v: 1, type: 'terminal.ended', hostId, terminalId, reason: endReason(why) })
            entry.viewers.clear()
            this.opts.onStreamEnd?.(hostId, why)
          },
        },
      )
      if (!current()) {
        stream.close()
        return
      }
      if (this.entries.get(k) !== entry || entry.viewers.size === 0) {
        stream.close()
        if (this.entries.get(k) === entry) this.entries.delete(k)
        return
      }
      entry.stream = stream
    } finally {
      if (current()) entry.opening = undefined
    }
  }
}

function pickSnapshot(s: RelaySnapshot) {
  return {
    ...(s.cwd ? { cwd: s.cwd } : {}),
    serialized: s.serialized,
    cols: s.cols,
    rows: s.rows,
    ...(s.gap ? { gap: true as const } : {}),
    ...(s.answered ? { answered: true as const } : {}),
  }
}
