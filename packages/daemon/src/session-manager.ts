import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { HostClient, HostRefused } from './host/client.js'
import { startHost } from './host/process.js'
import { StartupDa1 } from './host/startup-da1.js'
import { Screen } from './screen.js'
import { SessionLog, type Checkpoint } from './session-log.js'
import { defaultShell, type Shell } from './shells.js'

export type SessionInfo = {
  id: string
  pid: number
  cwd: string
  worktreeId?: string
  shell: string
  createdAt: string
  cols: number
  rows: number
  alive: boolean
  exitCode?: number
  /** 출력 일부가 빠졌거나, 빠지지 않았다고 확신할 수 없다. 한 번 켜지면 꺼지지 않는다. */
  gap: boolean
}
/** session.json. 호스트 PID, ptyId, 셸 PID가 모두 맞는 터미널만 같은 세션이다. */
export type SavedSession = SessionInfo & { hostPid: number; ptyId: number }

export type SessionSink = {
  snapshot(s: Checkpoint): void
  data(text: string): void
  resize(cols: number, rows: number): void
  exit(code: number | undefined): void
}
/** 스냅샷이 나오기 전에 온 것은 waiting에 모은다. */
type Viewer = { sink: SessionSink; waiting?: ((sink: SessionSink) => void)[] }
type Entry = {
  saved: SavedSession
  log: SessionLog
  screen: Screen
  decoder: StringDecoder
  viewers: Set<Viewer>
  startupDa1?: StartupDa1
}

export type ManagerOptions = {
  binary: string
  dir: string
  conptyDllPath?: string
  onHostLost(reason: string): void
  /** 기록 파일에 덧붙이는 방법. 시험에서 쓰기 실패를 흉내 낼 때만 바꾼다. */
  appendLog?: (path: string, data: Buffer) => void
}

const HOST_IDLE_MS = 15_000
/** 앞 데몬이 방금 죽었으면 호스트가 끊김을 알아챌 때까지 잠깐 거절된다. */
const BUSY_RETRY_MS = 2000
const MAX_SIZE = 1000

export class SessionManager {
  private readonly entries = new Map<string, Entry>()
  private nextPtyId: number
  private readonly lost: (reason: string) => void

  private constructor(
    private readonly opts: ManagerOptions,
    private readonly host: HostClient,
  ) {
    this.nextPtyId = host.hello.nextPtyId
    this.lost = (reason) => opts.onHostLost(reason)
    host.on('close', this.lost)
    host.on('data', (ptyId, data) => {
      const entry = this.byPty(ptyId)
      if (entry) this.output(entry, data)
    })
    host.on('exit', (ptyId, code) => {
      const entry = this.byPty(ptyId)
      if (entry) this.exited(entry, code)
    })
  }

  static async open(opts: ManagerOptions): Promise<SessionManager> {
    const address = await startHost({ binary: opts.binary, dir: opts.dir, idleTimeoutMs: HOST_IDLE_MS })
    const until = Date.now() + BUSY_RETRY_MS
    let host: HostClient | undefined
    while (!host) {
      try {
        host = await HostClient.connect({ ...address, startBuffered: true })
      } catch (e) {
        if (!(e instanceof HostRefused) || Date.now() > until) throw e
        await new Promise((r) => setTimeout(r, 50))
      }
    }
    const manager = new SessionManager(opts, host)
    mkdirSync(join(opts.dir, 'sessions'), { recursive: true, mode: 0o700 })
    await host.call({ op: 'resumeStream' })
    return manager
  }

  list(): SessionInfo[] {
    return [...this.entries.values()].map((e) => info(e.saved))
  }

  async create(opts: {
    cwd: string
    worktreeId?: string
    cols: number
    rows: number
    shell?: Shell
  }): Promise<SessionInfo> {
    checkSize(opts.cols, opts.rows)
    const shell = opts.shell ?? (await defaultShell())
    const saved: SavedSession = {
      id: randomUUID(),
      pid: 0,
      cwd: opts.cwd,
      ...(opts.worktreeId ? { worktreeId: opts.worktreeId } : {}),
      shell: shell.file.split(/[\\/]/).at(-1)!,
      createdAt: new Date().toISOString(),
      cols: opts.cols,
      rows: opts.rows,
      alive: true,
      gap: false,
      hostPid: this.host.hello.pid,
      ptyId: this.nextPtyId++,
    }
    // 셸을 띄운 직후 죽어도 다시 찾을 수 있게 먼저 저장한다. 출력이 응답보다 먼저 올 수도 있다.
    const entry = this.add(saved, new Screen(opts.cols, opts.rows))
    if (process.platform === 'win32') entry.startupDa1 = new StartupDa1()
    const { conptyDllPath } = this.opts
    try {
      this.save(entry)
      const { pid } = await this.host.call<{ pid: number }>({
        op: 'spawn',
        ptyId: saved.ptyId,
        file: shell.file,
        args: shell.args,
        cwd: opts.cwd,
        env: Object.entries({ ...process.env, TERM: 'xterm-256color' }),
        cols: opts.cols,
        rows: opts.rows,
        meta: JSON.stringify({ sessionId: saved.id }),
        ...(conptyDllPath ? { conptyDllPath } : {}),
      })
      saved.pid = pid
    } catch (e) {
      await this.remove(entry)
      throw e
    }
    this.update(entry)
    return info(saved)
  }

  write(id: string, data: string): void {
    const { saved } = this.get(id)
    if (!saved.alive) throw new Error(`끝난 터미널이다: ${id}`)
    this.host.write(saved.ptyId, Buffer.from(data))
  }

  async resize(id: string, cols: number, rows: number): Promise<void> {
    checkSize(cols, rows)
    const entry = this.get(id)
    if (!entry.saved.alive) return
    // 새 크기로 다시 그린 출력보다 먼저 화면과 기록에 반영한다.
    await this.host.call({ op: 'resize', ptyId: entry.saved.ptyId, cols, rows }, () => {
      Object.assign(entry.saved, { cols, rows })
      this.record(entry, () => entry.log.appendResize(cols, rows))
      entry.screen.resize(cols, rows)
      this.update(entry)
      this.notify(entry, (sink) => sink.resize(cols, rows))
    })
  }

  /** 스냅샷을 먼저 한 번, 그 뒤의 출력을 빠짐없이 한 번씩 준다. 돌려준 함수로 뗀다. */
  async attach(id: string, sink: SessionSink): Promise<() => void> {
    const entry = this.get(id)
    const viewer: Viewer = { sink, waiting: [] }
    // 이미 끝난 셸이면 끝났다는 알림이 다시 오지 않는다.
    const { alive, exitCode } = entry.saved
    if (!alive) viewer.waiting!.push((s) => s.exit(exitCode))
    entry.viewers.add(viewer)
    const snapshot = await entry.screen.snapshot()
    const detach = () => void entry.viewers.delete(viewer)
    const missed = viewer.waiting!
    delete viewer.waiting
    sink.snapshot(snapshot)
    for (const event of missed) event(sink)
    return detach
  }

  async close(id: string): Promise<void> {
    const entry = this.get(id)
    const { alive, ptyId, pid } = entry.saved
    if (alive) {
      // Windows에서는 Job에 든 자식까지 끝낸다. 다른 OS에서는 아무 일도 하지 않는다.
      await this.host.call({ op: 'terminateJob', ptyId, shellPid: pid })
      await this.host.call({ op: 'dispose', ptyId })
    }
    if (entry.saved.alive) this.exited(entry, undefined)
    await this.remove(entry)
  }

  /** 호스트와의 연결만 끊는다. 터미널은 계속 산다. */
  destroy(): void {
    this.host.off('close', this.lost)
    this.host.destroy()
    for (const entry of this.entries.values()) entry.screen.dispose()
    this.entries.clear()
  }

  private add(saved: SavedSession, screen: Screen): Entry {
    const log = SessionLog.open(this.sessionDir(saved.id), this.opts.appendLog)
    const entry: Entry = { saved, log, screen, decoder: new StringDecoder('utf8'), viewers: new Set() }
    this.entries.set(saved.id, entry)
    return entry
  }

  private output(entry: Entry, data: Buffer): void {
    // 기록은 받은 그대로 남긴다. 호스트의 재생 버퍼와 바이트로 맞춰 보기 때문이다.
    this.record(entry, () => entry.log.appendOutput(data))
    let shown = data
    if (entry.startupDa1) {
      const { rest, reply } = entry.startupDa1.push(data.toString('latin1'))
      if (reply) this.host.write(entry.saved.ptyId, Buffer.from(reply))
      shown = Buffer.from(rest, 'latin1')
    }
    entry.screen.write(shown)
    const text = entry.decoder.write(shown)
    if (text) this.notify(entry, (sink) => sink.data(text))
    if (entry.log.shouldRotate) this.rotate(entry)
  }

  private exited(entry: Entry, code: number | undefined): void {
    entry.saved.alive = false
    if (code !== undefined) entry.saved.exitCode = code
    this.update(entry)
    this.notify(entry, (sink) => sink.exit(code))
  }

  private rotate(entry: Entry): void {
    const commit = entry.log.beginRotate()
    entry.screen
      .snapshot()
      .then((checkpoint) => {
        if (this.entries.get(entry.saved.id) === entry) commit(checkpoint)
      })
      // 옛 체크포인트와 로그가 그대로 남아 있어 잃은 것은 없다. 다음 세대에서 다시 한다.
      .catch((e: Error) => console.error(`체크포인트를 쓰지 못했다: ${(e as NodeJS.ErrnoException).code ?? e.name}`))
  }

  /** 디스크에 못 써도 터미널은 계속 쓰게 하고, 기록이 빠졌다는 표시만 남긴다. */
  private record(entry: Entry, write: () => void): void {
    try {
      write()
    } catch (e) {
      if (entry.saved.gap) return
      console.error(`터미널 기록을 쓰지 못했다: ${(e as NodeJS.ErrnoException).code ?? 'unknown'}`)
      entry.saved.gap = true
      this.update(entry)
    }
  }

  private notify(entry: Entry, event: (sink: SessionSink) => void): void {
    for (const viewer of entry.viewers) {
      if (viewer.waiting) {
        viewer.waiting.push(event)
        continue
      }
      try {
        event(viewer.sink)
      } catch (e) {
        console.error(`화면 하나를 뗐다: ${(e as Error).name}`)
        entry.viewers.delete(viewer)
      }
    }
  }

  private async remove(entry: Entry): Promise<void> {
    this.entries.delete(entry.saved.id)
    entry.viewers.clear()
    entry.screen.dispose()
    await rm(this.sessionDir(entry.saved.id), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }

  private save({ saved }: Entry): void {
    const path = join(this.sessionDir(saved.id), 'session.json')
    writeFileSync(`${path}.tmp`, JSON.stringify(saved), { mode: 0o600 })
    renameSync(`${path}.tmp`, path)
  }

  private update(entry: Entry): void {
    try {
      this.save(entry)
    } catch (e) {
      console.error(`세션 정보를 쓰지 못했다: ${(e as NodeJS.ErrnoException).code ?? 'unknown'}`)
    }
  }

  private get(id: string): Entry {
    const entry = this.entries.get(id)
    if (!entry) throw new Error(`세션이 없다: ${id}`)
    return entry
  }

  private byPty(ptyId: number): Entry | undefined {
    for (const e of this.entries.values()) {
      if (e.saved.ptyId === ptyId && e.saved.hostPid === this.host.hello.pid) return e
    }
    return undefined
  }

  private sessionDir(id: string): string {
    return join(this.opts.dir, 'sessions', id)
  }
}

function info(saved: SavedSession): SessionInfo {
  const { hostPid: _hostPid, ptyId: _ptyId, ...rest } = saved
  return rest
}

function checkSize(cols: number, rows: number): void {
  for (const n of [cols, rows]) {
    if (!Number.isInteger(n) || n < 2 || n > MAX_SIZE) throw new Error(`터미널 크기가 잘못됐다: ${cols}x${rows}`)
  }
}
