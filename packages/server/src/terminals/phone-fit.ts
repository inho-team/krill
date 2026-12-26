import { EventEmitter } from 'node:events'

/** The client id used for phone-size requests and phone input (mostly a label, since orca goes by pairing). */
export const PHONE_CLIENT_ID = 'krill-phone'

type Size = { cols: number; rows: number }
type FitResult = { mode: 'mobile-fit' | 'desktop-fit'; cols: number; rows: number }

/** A key for one phone screen (one WebSocket). The same object means the same screen. */
export type PhoneViewer = object

export type FitEvent = {
  hostId: string
  terminalId: string
  mode: 'phone' | 'desktop'
  cols?: number
  rows?: number
  /** When it will be restored after the phone leaves (ms). */
  restoreAt?: number
}

export type PhoneFitOptions = {
  /** orca `terminal.resizeForClient` (phone size or restore). */
  resize(hostId: string, terminalId: string, size: Size | 'restore'): Promise<FitResult>
  settings(): { keepPhoneSize: boolean; restoreMinutes: number }
  log(line: string): void
  /** Length of one minute (ms) in the restore delay. Shortened in tests. Default 60000. */
  minuteMs?: number
}

type Entry = {
  hostId: string
  terminalId: string
  viewers: Set<PhoneViewer>
  size: Size
  timer?: ReturnType<typeof setTimeout>
  restoreAt?: number
}

const key = (hostId: string, terminalId: string) => `${hostId}\u0000${terminalId}`

/**
 * Phone-size terminals (design 6.4). While a phone screen is watching, asks orca for the phone size,
 * and after the last phone screen leaves, restores it itself N minutes later as configured (orca did not restore by itself, B0).
 * Emits a 'fit' event on every state change.
 */
export class PhoneFit extends EventEmitter {
  private readonly entries = new Map<string, Entry>()

  constructor(private readonly opts: PhoneFitOptions) {
    super()
  }

  async attach(viewer: PhoneViewer, hostId: string, terminalId: string, size: Size): Promise<void> {
    const k = key(hostId, terminalId)
    let e = this.entries.get(k)
    if (!e) {
      e = { hostId, terminalId, viewers: new Set(), size }
      this.entries.set(k, e)
    }
    e.viewers.add(viewer)
    this.cancelRestore(e)
    try {
      await this.fit(e, size)
    } catch (err) {
      // If it could not be fitted, do not keep this screen (so a desktop attaching late does not show a false phone-size bar).
      e.viewers.delete(viewer)
      if (e.viewers.size === 0 && this.entries.get(k) === e) this.entries.delete(k)
      throw err
    }
  }

  isPhone(viewer: PhoneViewer, hostId: string, terminalId: string): boolean {
    return this.entries.get(key(hostId, terminalId))?.viewers.has(viewer) ?? false
  }

  /** Fits again when the phone screen's size changes (such as on rotation). */
  async resize(viewer: PhoneViewer, hostId: string, terminalId: string, size: Size): Promise<void> {
    const e = this.entries.get(key(hostId, terminalId))
    if (e?.viewers.has(viewer)) await this.fit(e, size)
  }

  detach(viewer: PhoneViewer, hostId: string, terminalId: string): void {
    const e = this.entries.get(key(hostId, terminalId))
    if (!e?.viewers.delete(viewer) || e.viewers.size > 0) return
    const { keepPhoneSize, restoreMinutes } = this.opts.settings()
    if (keepPhoneSize) return this.emitState(e)
    const delay = restoreMinutes * (this.opts.minuteMs ?? 60_000)
    e.restoreAt = Date.now() + delay
    e.timer = setTimeout(() => void this.restore(e.hostId, e.terminalId), delay)
    this.emitState(e)
  }

  detachAll(viewer: PhoneViewer): void {
    for (const e of this.entries.values()) if (e.viewers.has(viewer)) this.detach(viewer, e.hostId, e.terminalId)
  }

  /** State of terminals at phone size now (told to desktop screens that attach late). */
  state(hostId: string, terminalId: string): FitEvent | undefined {
    const e = this.entries.get(key(hostId, terminalId))
    return e ? this.event(e) : undefined
  }

  all(): FitEvent[] {
    return [...this.entries.values()].map((e) => this.event(e))
  }

  /** Restores right away (desktop Restore button, restore timer, server shutdown). */
  async restore(hostId: string, terminalId: string): Promise<void> {
    const k = key(hostId, terminalId)
    const e = this.entries.get(k)
    if (e) this.cancelRestore(e)
    this.entries.delete(k)
    try {
      const r = await this.opts.resize(hostId, terminalId, 'restore')
      this.emit('fit', { hostId, terminalId, mode: 'desktop', cols: r.cols, rows: r.rows } satisfies FitEvent)
    } catch (err) {
      this.opts.log(`could not restore from phone size (${terminalId}): ${(err as Error).message}`)
      this.emit('fit', { hostId, terminalId, mode: 'desktop' } satisfies FitEvent)
    }
  }

  /** Restores every terminal left at phone size when the server shuts down. */
  async closeAll(): Promise<void> {
    await Promise.all([...this.entries.values()].map((e) => this.restore(e.hostId, e.terminalId)))
  }

  private async fit(e: Entry, size: Size): Promise<void> {
    e.size = size
    const r = await this.opts.resize(e.hostId, e.terminalId, size)
    e.size = { cols: r.cols, rows: r.rows }
    this.emitState(e)
  }

  private cancelRestore(e: Entry): void {
    clearTimeout(e.timer)
    e.timer = undefined
    e.restoreAt = undefined
  }

  private event(e: Entry): FitEvent {
    return {
      hostId: e.hostId,
      terminalId: e.terminalId,
      mode: 'phone',
      cols: e.size.cols,
      rows: e.size.rows,
      ...(e.restoreAt !== undefined ? { restoreAt: e.restoreAt } : {}),
    }
  }

  private emitState(e: Entry): void {
    this.emit('fit', this.event(e))
  }
}
