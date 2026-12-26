import { serverText } from '../i18n/server-text'
import {
  daemonFailureIn,
  type ClientMessage,
  type DaemonFailure,
  type HostSummary,
  type ServerMessage,
} from '@pitter/protocol'
import { isSshHost } from '../../../web/src/api/terminal-id'
import { createInputBatcher } from '../../../web/src/terminal/input'
import type { Live } from './live'

export type TerminalRef = { hostId: string; terminalId: string }
export type PaneView = {
  /** Input is sent only when live. */
  phase: 'loading' | 'live' | 'ended'
  /** Why the SSH terminal ended. lost means the server disconnected; gone means it ended while not being viewed. It does not reattach by itself. */
  end?: 'lost' | 'gone'
  /** Output was lost while the computer's terminal connection restarted. */
  gap: boolean
  /** Why the computer refused. Cleared when the next screen arrives. */
  problem?: string
  /** The reason, when the Pitter daemon refused. Shown instead of problem. */
  daemon?: DaemonFailure | undefined
}
export type PaneSink = {
  snapshot(s: { data: string; cols: number; rows: number; answered: boolean }): void
  write(data: string): void
}
type Size = { cols: number; rows: number }

const REATTACH_MS = [1000, 2000, 5000, 10_000]
/** Collects this much output and draws it at once. */
const WRITE_MS = 16

/** A terminal held by the Pitter daemon works even when the orca app is off. */
export const servesTerminals = (h: HostSummary) => h.state === 'connected' || h.daemon?.state === 'connected'

/** The view of one terminal. It reattaches by itself after a disconnect and receives the screen from scratch each time. */
export class Pane {
  view: PaneView = { phase: 'loading', gap: false }
  private readonly ref: TerminalRef
  private readonly ssh: boolean
  private readonly listeners = new Set<() => void>()
  private readonly out: { push(data: string): void; flush(): void }
  private leave: (() => void) | undefined
  private sink: PaneSink | undefined
  private size: Size | undefined
  /** The size last reported to the computer. */
  private told: Size | undefined
  private reachable = false
  private attaching: string | undefined
  private tries = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly live: Live,
    { hostId, terminalId }: TerminalRef,
  ) {
    this.ref = { hostId, terminalId }
    this.ssh = isSshHost(hostId)
    this.out = createInputBatcher((data) => this.sink?.write(data), { delayMs: WRITE_MS })
  }

  /** Stays connected while the screen is up. Calling the returned function detaches it. */
  open(sink: PaneSink): () => void {
    this.sink = sink
    this.leave = this.live.join({ closed: () => this.lost(), receive: (m) => this.receive(m) })
    this.reachable = this.served(this.live.hosts)
    this.attach()
    return () => {
      clearTimeout(this.timer)
      this.leave?.()
      this.leave = undefined
      this.sink = undefined
      this.send({ v: 1, type: 'terminal.detach', ...this.ref })
    }
  }

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** Ready to draw. It also receives from the start when the page reloads. */
  ready(size: Size): void {
    this.size = size
    this.attach()
  }

  resize(size: Size): void {
    if (!this.size) return
    this.size = size
    if (this.view.phase === 'live') this.tell()
  }

  /** false if it was not sent. Text typed while disconnected is not queued to be sent later. */
  input(data: string): boolean {
    return this.view.phase === 'live' && this.send({ v: 1, type: 'terminal.input', ...this.ref, data })
  }

  private tell(): void {
    const { size, told } = this
    if (!size || (told?.cols === size.cols && told.rows === size.rows)) return
    if (this.send({ v: 1, type: 'terminal.resize', ...this.ref, ...size })) this.told = size
  }

  private send(m: ClientMessage): boolean {
    return this.live.post(m)
  }

  private served(hosts: HostSummary[]): boolean {
    // SSH terminals are held by the Pitter server and are not in the computer's list.
    if (this.ssh) return this.live.online
    return hosts.some((h) => h.id === this.ref.hostId && servesTerminals(h))
  }

  private receive(m: ServerMessage): void {
    if (m.type === 'hosts.changed') {
      const now = this.served(m.hosts)
      const back = now && !this.reachable
      this.reachable = now
      if (back) this.attach()
      else if (!now) this.lost()
      return
    }
    if (m.type === 'error') {
      if (m.reqId !== undefined && m.reqId === this.attaching)
        return this.ssh ? this.finish('gone') : this.failed(serverText(m.message), daemonFailureIn(m))
      // Input and resizes have no number.
      if (m.reqId === undefined && this.view.phase === 'live')
        this.show({ problem: serverText(m.message), daemon: daemonFailureIn(m) })
      return
    }
    if (!('terminalId' in m) || m.hostId !== this.ref.hostId || m.terminalId !== this.ref.terminalId) return
    if (m.type === 'terminal.snapshot') {
      this.attaching = undefined
      this.tries = 0
      clearTimeout(this.timer)
      // The output collected earlier is already in this screen.
      this.out.flush()
      this.sink?.snapshot({ data: m.serialized, cols: m.cols, rows: m.rows, answered: m.answered === true })
      this.view = { phase: 'live', gap: this.view.gap || m.gap === true }
      this.changed()
      // If the keyboard opened while attaching, the size changed in the meantime.
      this.tell()
    } else if (m.type === 'terminal.data') this.out.push(m.data)
    else if (m.type === 'terminal.ended') this.ended(m.reason)
  }

  private ended(reason: string): void {
    this.out.flush()
    if (reason === 'slow-client') this.attach()
    else if (this.ssh && reason === 'ssh_lost') this.finish('lost')
    else if (reason === 'end') this.finish()
    else this.failed()
  }

  private attach(): void {
    clearTimeout(this.timer)
    if (!this.leave || !this.size || !this.reachable || this.over) return
    this.attaching = this.live.nextId()
    if (!this.send({ v: 1, type: 'terminal.attach', reqId: this.attaching, ...this.ref, ...this.size }))
      this.attaching = undefined
    this.told = this.size
  }

  /** The connection was lost. When it is back, hosts.changed arrives and it reattaches. */
  private lost(): void {
    this.reachable = false
    this.attaching = undefined
    clearTimeout(this.timer)
    if (!this.over) this.show({ phase: 'loading' })
  }

  /** An ended SSH terminal. There is nothing to reattach to, so keep the last screen. */
  private get over(): boolean {
    return this.ssh && this.view.phase === 'ended'
  }

  private finish(end?: PaneView['end']): void {
    this.attaching = undefined
    clearTimeout(this.timer)
    this.show({ phase: 'ended', ...(end ? { end } : {}) })
  }

  private failed(problem?: string, daemon?: DaemonFailure): void {
    this.attaching = undefined
    this.show({ phase: 'loading', ...(problem === undefined ? {} : { problem, daemon }) })
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.attach(), REATTACH_MS[Math.min(this.tries++, REATTACH_MS.length - 1)])
  }

  private show(change: Partial<PaneView>): void {
    this.view = { ...this.view, ...change }
    this.changed()
  }

  private changed(): void {
    for (const fn of this.listeners) fn()
  }
}
