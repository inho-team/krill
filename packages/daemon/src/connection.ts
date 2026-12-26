import type { WebSocket } from 'ws'
import { DaemonError } from './errors.js'
import { ToDaemon, type FromDaemon, type ScreenInfo } from './protocol.js'
import type { TerminalPort } from './no-terminals.js'
import { posixShells, launchProfile, windowsShells, type Shell } from './shells.js'

/** Past this backlog, skip that terminal's output. Kept small so pings still arrive on time on slow networks. */
const SLOW_BYTES = 2 * 1024 * 1024
/** Once it drops below this, let it catch up with a new snapshot. */
const CAUGHT_UP_BYTES = 512 * 1024
const CATCH_UP_MS = 100

/** What this daemon handles, sent in hello */
export type Duties = { terminals: boolean; screen?: ScreenInfo }

/** State of viewing one terminal. Discarded and recreated on detach or reattach. */
type Watch = { off: boolean; detach?: () => void }

/** A connection to one Pitter server. Carries several terminals together. */
export class Connection {
  private readonly watches = new Map<string, Watch>()
  private readonly behind = new Set<string>()
  private timer: NodeJS.Timeout | undefined

  private readonly profiles = process.platform === 'win32' ? windowsShells() : undefined
  private readonly unix: string[]
  constructor(
    private readonly ws: WebSocket,
    private readonly manager: TerminalPort,
    private readonly shell: Shell | undefined,
    self: { app?: string; build?: number } = {},
    duties: Duties = { terminals: true },
  ) {
    this.unix = !this.profiles && duties.terminals && !this.shell ? posixShells() : []
    const offChange = manager.onChange(() => this.send({ type: 'sessions', sessions: manager.list() }))
    ws.on('message', (raw) => void this.receive(String(raw)))
    ws.once('close', () => {
      offChange()
      clearInterval(this.timer)
      for (const id of this.watches.keys()) this.detach(id)
    })
    this.send({
      type: 'hello',
      v: 1,
      ...(this.profiles && duties.terminals && !this.shell
        ? { windowsShells: Array.from(this.profiles.keys()), supportsWslDistro: this.profiles.has('wsl.exe') }
        : {}),
      ...(this.unix.length ? { posixShells: this.unix } : {}),
      platform: process.platform,
      ...(self.app ? { app: self.app } : {}),
      ...(self.build ? { build: self.build } : {}),
      ...(duties.terminals ? {} : { terminals: false }),
      ...(duties.screen ? { screen: duties.screen } : {}),
      sessions: manager.list(),
    })
  }

  /** Reports that the screen module's on/off state or permissions changed. */
  sendScreen(screen: ScreenInfo): void {
    this.send({ type: 'screen', screen })
  }

  private async receive(text: string): Promise<void> {
    let reqId: string | undefined
    try {
      const raw = JSON.parse(text) as { reqId?: unknown; type?: unknown } | null
      if (typeof raw?.reqId === 'string') reqId = raw.reqId
      const parsed = ToDaemon.safeParse(raw)
      if (!parsed.success) throw new DaemonError('unsupported', `Unknown message: ${String(raw?.type).slice(0, 40)}`)
      const session = await this.handle(parsed.data)
      if (reqId) this.send({ type: 'reply', reqId, ok: true, ...(session ? { session } : {}) })
    } catch (e) {
      // Failures of requests that expect no reply (input and so on) show up through exit or the list.
      if (!reqId) return
      const failure = e instanceof DaemonError ? e.failure : 'failed'
      this.send({ type: 'reply', reqId, ok: false, message: (e as Error).message, failure })
    }
  }

  private async handle(m: ToDaemon) {
    switch (m.type) {
      case 'create': {
        const { cwd, worktreeId, cols, rows } = m
        const opts = { cwd, worktreeId, cols, rows }
        const shell = launchProfile(m, this.profiles, this.unix, this.shell)
        return await this.manager.create({ ...opts, ...(shell ? { shell } : {}) })
      }
      case 'attach':
        return void (await this.attach(m.id))
      case 'detach':
        return this.detach(m.id)
      case 'input':
        return this.manager.write(m.id, m.data)
      case 'resize':
        return await this.manager.resize(m.id, m.cols, m.rows)
      case 'close':
        return await this.manager.close(m.id)
    }
  }

  private async attach(id: string): Promise<void> {
    this.detach(id)
    const found = this.manager.list().find((s) => s.id === id)
    if (!found) return this.send({ type: 'gone', id })
    const watch: Watch = { off: false }
    this.watches.set(id, watch)
    const send = (m: FromDaemon) => {
      if (!watch.off) this.send(m)
    }
    let detach: () => void
    try {
      detach = await this.manager.attach(id, {
        snapshot: (s) => {
          // A loss may have come to light while waiting.
          const gap = this.manager.list().find((x) => x.id === id)?.gap ?? found.gap
          send({ type: 'snapshot', id, ...s, gap })
        },
        data: (data) => {
          if (watch.off) return
          if (this.ws.bufferedAmount > SLOW_BYTES) this.fallBehind(id)
          else this.send({ type: 'data', id, data })
        },
        resize: (cols, rows) => send({ type: 'resized', id, cols, rows }),
        exit: (code) => send({ type: 'exit', id, ...(code === undefined ? {} : { exitCode: code }) }),
      })
    } catch {
      // Do not leave a blank screen. Opening it again attaches anew.
      send({ type: 'gone', id })
      return
    }
    if (watch.off) detach()
    else watch.detach = detach
  }

  private detach(id: string): void {
    this.behind.delete(id)
    const watch = this.watches.get(id)
    if (!watch) return
    watch.off = true
    watch.detach?.()
    this.watches.delete(id)
  }

  /** Drops output so other screens and the shell are not blocked, then resumes from a new snapshot once the backlog drains. */
  private fallBehind(id: string): void {
    this.detach(id)
    this.behind.add(id)
    this.timer ??= setInterval(() => {
      if (this.ws.bufferedAmount > CAUGHT_UP_BYTES) return
      const [next] = this.behind
      if (next !== undefined) void this.attach(next)
      if (this.behind.size > 0) return
      clearInterval(this.timer)
      this.timer = undefined
    }, CATCH_UP_MS)
  }

  private send(m: FromDaemon): void {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(m))
  }
}
