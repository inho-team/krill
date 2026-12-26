import type { OrcaConnection, TerminalEnd, TerminalStreamHandle, TerminalStreamSink } from '@pitter/orca-client'
import type { ServerMessage } from '@pitter/protocol'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { type RelaySnapshot } from '../hosts/daemon-connection.js'

/** One screen watching a terminal (one WebSocket connection). */
export type Viewer = { send(message: ServerMessage): void; bufferedAmount(): number }

/** If more bytes than this are waiting on a screen's WS, that screen is disconnected (it attaches again). */
export const SLOW_VIEWER_BYTES = 4 * 1024 * 1024
/** Output after the snapshot is gathered up to this much for screens that join late. Beyond it, the next attach resubscribes. */
export const BACKLOG_BYTES = 2 * 1024 * 1024
/** A snapshot arriving within this long after a screen changed the size may still have the old size. */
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
  /** Subscription generation. Filters out late notices from old subscriptions we closed. */
  gen: number
}

/** Daemon terminals also report whether output was lost, and a mark that the server side answers terminal queries. */
export type RelayOptions = {
  deps: Pick<OrcaDeps, 'openTerminalStream'>
  connection: (hostId: string) => OrcaConnection
  clientId: string
  /** Given when different terminals are handled by different owners. Without it, all are opened through orca. */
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
 * Several screens share one orca terminal subscription. A screen that joins late gets the snapshot plus the output after it.
 * When the last screen leaves, the orca subscription is closed.
 */
export class TerminalRelay {
  private readonly entries = new Map<string, Entry>()

  constructor(private readonly opts: RelayOptions) {}

  async attach(viewer: Viewer, hostId: string, terminalId: string, cols: number, rows: number): Promise<void> {
    const k = key(hostId, terminalId)
    let entry = this.entries.get(k)
    // If the gathered output passed the limit, resubscribe to get a new snapshot. Screens already watching just continue.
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

  /** After the screen is cleared or the input mode reset, both the existing snapshot and the output after it are invalid. */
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
      // The existing subscription is already closed, so tell each screen to reconnect.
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

  /** When a screen disconnects, removes it from every terminal it was watching. */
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
      // If removing a slow screen leaves nobody watching, clean up as with detach (so no subscription or gathered output remains).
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
            // The daemon does not give a new snapshot when the size changes. A screen that attaches late resubscribes to get the new size.
            if (!current() || r.mode !== 'krill') return
            entry.overflow = true
            entry.backlog = []
            entry.backlogBytes = 0
            // If screens other than the one that changed the size are watching, they are drawing at the old size.
            // The same goes for a lone screen that got an old-size snapshot after changing the size.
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
    serialized: s.serialized,
    cols: s.cols,
    rows: s.rows,
    ...(s.cwd ? { cwd: s.cwd } : {}),
    ...(s.gap ? { gap: true as const } : {}),
    ...(s.answered ? { answered: true as const } : {}),
  }
}
