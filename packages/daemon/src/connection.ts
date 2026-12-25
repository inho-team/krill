import type { WebSocket } from 'ws'
import { ToDaemon, type FromDaemon, type ScreenInfo } from './protocol.js'
import type { TerminalPort } from './no-terminals.js'
import { posixShells, launchProfile, windowsShells, type Shell } from './shells.js'

/** 이보다 밀리면 그 터미널의 출력을 건너뛴다. 느린 망에서도 ping이 제때 닿게 작게 둔다. */
const SLOW_BYTES = 2 * 1024 * 1024
/** 이 아래로 내려오면 새 스냅샷으로 따라잡게 한다. */
const CAUGHT_UP_BYTES = 512 * 1024
const CATCH_UP_MS = 100

/** hello에 담을 이 데몬이 맡는 일 */
export type Duties = { terminals: boolean; screen?: ScreenInfo }

/** 터미널 하나를 보는 중인 상태. 떼거나 다시 붙으면 버리고 새로 만든다. */
type Watch = { off: boolean; detach?: () => void }

/** Pitter 서버 하나와의 연결. 터미널 여럿을 함께 나른다. */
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

  /** 화면 모듈의 켜짐이나 권한이 바뀌었음을 알린다. */
  sendScreen(screen: ScreenInfo): void {
    this.send({ type: 'screen', screen })
  }

  private async receive(text: string): Promise<void> {
    let reqId: string | undefined
    try {
      const raw = JSON.parse(text) as { reqId?: unknown; type?: unknown } | null
      if (typeof raw?.reqId === 'string') reqId = raw.reqId
      const parsed = ToDaemon.safeParse(raw)
      if (!parsed.success) throw new Error(`모르는 메시지: ${String(raw?.type).slice(0, 40)}`)
      const session = await this.handle(parsed.data)
      if (reqId) this.send({ type: 'reply', reqId, ok: true, ...(session ? { session } : {}) })
    } catch (e) {
      // 답을 기다리지 않는 요청(입력 등)의 실패는 exit나 목록으로 알게 된다.
      if (reqId) this.send({ type: 'reply', reqId, ok: false, message: (e as Error).message })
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
          // 기다리는 사이에 유실이 드러났을 수 있다.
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
      // 빈 화면으로 두지 않는다. 다시 열면 새로 붙는다.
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

  /** 다른 화면과 셸을 막지 않게 출력을 버리고, 밀린 것이 빠지면 새 스냅샷부터 다시 준다. */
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
