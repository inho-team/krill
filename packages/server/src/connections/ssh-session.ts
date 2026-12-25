import type { SshShell } from '@pitter/connections'
import serialize from '@xterm/addon-serialize'
import unicode11 from '@xterm/addon-unicode11'
import headless from '@xterm/headless'

/** 늦게 붙은 화면에 줄 지난 출력의 줄 수. */
const SCROLLBACK = 5000
/** 풀지 못하고 쌓인 글이 이보다 많으면 서버가 보내는 것을 멈추고, 이만큼 줄면 다시 받는다. */
const HIGH = 1024 * 1024
const LOW = 256 * 1024

type Size = { cols: number; rows: number }
type End = { reason?: string; error?: string }
/** 터미널 중계(TerminalRelay)가 받는 모양과 같다. */
export type SshSink = {
  onSnapshot(s: Size & { serialized: string; answered: boolean }): void
  onData(data: string): void
  onResize(r: Size & { mode: string }): void
  onEnd(why: End): void
}

export type SshSessionOptions = {
  shell: SshShell
  /** 셸이 끝난 이유가 연결이 끊긴 것인가. */
  lost(): boolean
  /** 보는 화면이 없는 채로 이만큼 지나면 끊는다. */
  idleMs: number
  ended(): void
}

/**
 * 셸 하나와 그 화면 상태. 서버가 화면을 함께 그려 두고 늦게 붙은 화면에 준다.
 * 출력은 이 화면에 그린 순서대로 내보낸다. 그래야 스냅샷과 그 뒤 출력이 겹치거나 빠지지 않는다.
 */
export class SshSession {
  private readonly term: InstanceType<typeof headless.Terminal>
  private readonly serializer = new serialize.SerializeAddon()
  /** 스냅샷을 받아 출력을 이어 받는 화면. */
  private readonly ready = new Set<SshSink>()
  /** 붙어 있는 화면. 아직 스냅샷을 받지 못한 화면도 들어 있다. */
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
    // 커서 위치 같은 단말 질의에는 여기서만 답한다. 화면마다 답하면 여러 번 들어간다.
    this.term.onData((reply) => shell.write(reply))
    shell.on('data', (data) => this.receive(data))
    shell.on('exit', (exit) => {
      // 남은 출력을 다 내보낸 뒤에 끝을 알린다.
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
    // 이미 받은 출력을 다 그린 다음의 화면을 준다.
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

  /** 사용자가 닫았다. */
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
