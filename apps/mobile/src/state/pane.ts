import type { ClientMessage, HostSummary, ServerMessage } from '@pitter/protocol'
import { isSshHost } from '../../../web/src/api/terminal-id'
import { createInputBatcher } from '../../../web/src/terminal/input'
import type { Live } from './live'

export type TerminalRef = { hostId: string; terminalId: string }
export type PaneView = {
  /** live일 때만 입력을 보낸다. */
  phase: 'loading' | 'live' | 'ended'
  /** SSH 터미널이 끝난 까닭. lost는 서버와 끊긴 것, gone은 보지 않는 사이 끝난 것이다. 스스로 다시 붙지 않는다. */
  end?: 'lost' | 'gone'
  /** 컴퓨터의 터미널 연결이 다시 시작하는 사이 출력이 빠졌다. */
  gap: boolean
  /** 컴퓨터가 거절한 까닭. 다음 화면을 받으면 지운다. */
  problem?: string
}
export type PaneSink = {
  snapshot(s: { data: string; cols: number; rows: number; answered: boolean }): void
  write(data: string): void
}
type Size = { cols: number; rows: number }

const REATTACH_MS = [1000, 2000, 5000, 10_000]
/** 출력을 이만큼 모아 한 번에 그린다. */
const WRITE_MS = 16

/** 터미널은 Pitter 데몬이 맡고 있으면 orca 앱이 꺼져 있어도 쓸 수 있다. */
export const servesTerminals = (h: HostSummary) => h.state === 'connected' || h.daemon?.state === 'connected'

/** 터미널 하나를 보는 화면. 끊기면 스스로 다시 붙고, 붙을 때마다 화면을 처음부터 받는다. */
export class Pane {
  view: PaneView = { phase: 'loading', gap: false }
  private readonly ref: TerminalRef
  private readonly ssh: boolean
  private readonly listeners = new Set<() => void>()
  private readonly out: { push(data: string): void; flush(): void }
  private leave: (() => void) | undefined
  private sink: PaneSink | undefined
  private size: Size | undefined
  /** 컴퓨터에 마지막으로 알린 크기. */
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

  /** 화면이 떠 있는 동안 잇는다. 돌려준 것을 부르면 뗀다. */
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

  /** 그릴 준비가 됐다. 페이지가 다시 떴을 때도 처음부터 받는다. */
  ready(size: Size): void {
    this.size = size
    this.attach()
  }

  resize(size: Size): void {
    if (!this.size) return
    this.size = size
    if (this.view.phase === 'live') this.tell()
  }

  /** 보내지 않았으면 false다. 끊긴 동안 친 글을 모아 두었다가 보내지 않는다. */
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
    // SSH 터미널은 Pitter 서버가 쥐고 있어 컴퓨터 목록에 없다.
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
        return this.ssh ? this.finish('gone') : this.failed(m.message)
      // 입력과 크기 변경에는 번호가 없다.
      if (m.reqId === undefined && this.view.phase === 'live') this.show({ problem: m.message })
      return
    }
    if (!('terminalId' in m) || m.hostId !== this.ref.hostId || m.terminalId !== this.ref.terminalId) return
    if (m.type === 'terminal.snapshot') {
      this.attaching = undefined
      this.tries = 0
      clearTimeout(this.timer)
      // 앞서 모은 출력은 이 화면에 이미 들어 있다.
      this.out.flush()
      this.sink?.snapshot({ data: m.serialized, cols: m.cols, rows: m.rows, answered: m.answered === true })
      this.view = { phase: 'live', gap: this.view.gap || m.gap === true }
      this.changed()
      // 붙는 동안 자판이 열렸으면 크기가 그사이 바뀌었다.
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

  /** 연결이 끊겼다. 다시 이어지면 hosts.changed가 와서 붙는다. */
  private lost(): void {
    this.reachable = false
    this.attaching = undefined
    clearTimeout(this.timer)
    if (!this.over) this.show({ phase: 'loading' })
  }

  /** 끝난 SSH 터미널. 다시 붙을 곳이 없어 마지막 화면을 남긴다. */
  private get over(): boolean {
    return this.ssh && this.view.phase === 'ended'
  }

  private finish(end?: PaneView['end']): void {
    this.attaching = undefined
    clearTimeout(this.timer)
    this.show({ phase: 'ended', ...(end ? { end } : {}) })
  }

  private failed(problem?: string): void {
    this.attaching = undefined
    this.show({ phase: 'loading', ...(problem === undefined ? {} : { problem }) })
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
