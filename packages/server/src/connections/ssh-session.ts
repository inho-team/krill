import type { SshShell } from '@pitter/connections'
import serialize from '@xterm/addon-serialize'
import unicode11 from '@xterm/addon-unicode11'
import headless from '@xterm/headless'

/** Lines of past output given to a screen that attaches late. */
const SCROLLBACK = 5000
/** If more unprocessed text than this piles up, the server is told to stop sending; once it falls to this, receiving resumes. */
const HIGH = 1024 * 1024
const LOW = 256 * 1024

type Size = { cols: number; rows: number }
type End = { reason?: string; error?: string }
/** Same shape as what the terminal relay (TerminalRelay) takes. */
export type SshSink = {
  onSnapshot(s: Size & { serialized: string; answered: boolean }): void
  onData(data: string): void
  onResize(r: Size & { mode: string }): void
  onEnd(why: End): void
}

export type SshSessionOptions = {
  shell: SshShell
  /** Whether the shell ended because the connection dropped. */
  lost(): boolean
  /** Disconnects after this long with no screen watching. */
  idleMs: number
  ended(): void
}

/**
 * One shell and its screen state. The server draws the screen too and gives it to screens that attach late.
 * Output is emitted in the order it was drawn on this screen, so that the snapshot and the output after it neither overlap nor miss anything.
 */
export class SshSession {
  private readonly term: InstanceType<typeof headless.Terminal>
  private readonly serializer = new serialize.SerializeAddon()
  /** Screens that got the snapshot and are receiving output. */
  private readonly ready = new Set<SshSink>()
  /** Attached screens, including ones that have not received the snapshot yet. */
  private readonly viewers = new Set<SshSink>()
  private waiting = 0
  private paused = false
  private over = false
  private idle: ReturnType<typeof setTimeout> | undefined

  constructor(
    readonly id: string,
    size: Size,
    private readonly opts: SshSessionOptions,
  ) {
    this.term = new headless.Terminal({ ...size, scrollback: SCROLLBACK, allowProposedApi: true })
    this.term.loadAddon(this.serializer)
    this.term.loadAddon(new unicode11.Unicode11Addon())
    this.term.unicode.activeVersion = '11'
    const { shell } = opts
    // Terminal queries such as the cursor position are answered only here. If each screen answered, it would go in several times.
    this.term.onData((reply) => shell.write(reply))
    shell.on('data', (data) => this.receive(data))
    shell.on('exit', (exit) => {
      // Announce the end after all remaining output is sent.
      this.term.write('', () => {
        const lost = exit.code === undefined && exit.signal === undefined && opts.lost()
        this.finish(lost ? { error: 'ssh_lost' } : { reason: 'end' })
      })
    })
    this.watchIdle()
  }

  get alive(): boolean {
    return !this.over
  }

  get cols(): number {
    return this.term.cols
  }

  get rows(): number {
    return this.term.rows
  }

  open(sink: SshSink): { close(): void } {
    let closed = false
    clearTimeout(this.idle)
    // Give the screen after all output received so far has been drawn.
    this.term.write('', () => {
      if (closed || this.over) return
      this.ready.add(sink)
      const serialized = this.serializer.serialize({ scrollback: SCROLLBACK })
      sink.onSnapshot({ serialized, cols: this.cols, rows: this.rows, answered: true })
    })
    this.viewers.add(sink)
    return {
      close: () => {
        if (closed) return
        closed = true
        this.ready.delete(sink)
        this.viewers.delete(sink)
        this.watchIdle()
      },
    }
  }

  input(data: string): void {
    this.opts.shell.write(data)
  }

  resize(cols: number, rows: number): void {
    if (this.over || (cols === this.cols && rows === this.rows)) return
    this.term.resize(cols, rows)
    this.opts.shell.resize(cols, rows)
    for (const sink of this.ready) sink.onResize({ mode: 'krill', cols, rows })
  }

  /** The user closed it. */
  close(): void {
    this.opts.shell.close()
    this.finish({ reason: 'end' })
  }

  private receive(data: string): void {
    if (this.over) return
    this.waiting += data.length
    if (this.waiting > HIGH && !this.paused) {
      this.paused = true
      this.opts.shell.pause()
    }
    this.term.write(data, () => {
      this.waiting -= data.length
      if (this.paused && this.waiting < LOW) {
        this.paused = false
        this.opts.shell.resume()
      }
      if (!this.over) for (const sink of this.ready) sink.onData(data)
    })
  }

  private watchIdle(): void {
    clearTimeout(this.idle)
    if (this.over || this.viewers.size > 0) return
    this.idle = setTimeout(() => this.close(), this.opts.idleMs)
    this.idle.unref()
  }

  private finish(why: End): void {
    if (this.over) return
    this.over = true
    clearTimeout(this.idle)
    const viewers = [...this.viewers]
    this.viewers.clear()
    this.ready.clear()
    for (const sink of viewers) sink.onEnd(why)
    this.term.dispose()
    this.opts.ended()
  }
}
