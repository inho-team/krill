import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentState } from '@pitter/protocol'
import { HostClient, HostRefused, type HostSession } from './host/client.js'
import { startHost } from './host/process.js'
import { StartupDa1 } from './host/startup-da1.js'
import { Screen } from './screen.js'
import { AgentStatus, type SavedStatus } from './program-status.js'
import { recover } from './recover.js'
import { loadSessions, metaOf, planRestore, type Meta } from './restore.js'
import { SessionLog, writeFile, type Checkpoint, type WriteFile } from './session-log.js'
import { defaultShell, type Shell, shellEnv } from './shells.js'

export type SessionInfo = {
  id: string
  pid: number
  cwd: string
  worktreeId?: string
  shell: string
  /** 프로그램이 정한 창 제목. 없으면 셸 이름. */
  title: string
  createdAt: string
  cols: number
  rows: number
  alive: boolean
  exitCode?: number
  /** 출력 일부가 빠졌거나, 빠지지 않았다고 확신할 수 없다. 한 번 켜지면 꺼지지 않는다. */
  gap: boolean
  /** 이 터미널에서 도는 에이전트가 알린 상태. */
  agent?: AgentState
}
/** session.json. 호스트 PID, ptyId, 셸 PID가 모두 맞는 터미널만 같은 세션이다. */
export type SavedSession = Omit<SessionInfo, 'title' | 'agent'> & {
  hostPid: number
  ptyId: number
  /** 앞 버전 데몬은 이 파일의 값을 그대로 내보낸다. 낡은 상태가 나가지 않게 agent와 다른 이름을 쓴다. */
  status?: SavedStatus
}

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
  /** 기록을 열 수 없으면 없다. 터미널은 기록 없이 계속 쓴다. */
  log?: SessionLog
  screen: Screen
  title?: string
  agent?: AgentState | undefined
  /** 상태가 바뀌어 곧 저장하고 알린다. */
  statusTimer?: NodeJS.Timeout | undefined
  /** session.json에 못 쓴 내용이 있어 다시 쓰려고 기다린다. */
  retry?: NodeJS.Timeout
  viewers: Set<Viewer>
  startupDa1?: StartupDa1
  /** 이번 차례에 받은 출력. 호스트가 수십 바이트씩 나눠 주므로 묶어서 처리한다. */
  batch?: Buffer[]
  /** 다시 붙는 동안 온 출력과 종료. 기록과 이어 붙인 다음에 처리한다. */
  held?: { data: Buffer[]; exitCode?: number }
}

export type ManagerOptions = {
  binary: string
  dir: string
  conptyDllPath?: string
  onHostLost(reason: string): void
  /** 시험에서 쓰기 실패를 흉내 낼 때만 바꾼다. */
  writeFile?: WriteFile
}

const HOST_IDLE_MS = 15_000
/** 앞 데몬이 방금 죽었으면 호스트가 끊김을 알아챌 때까지 잠깐 거절된다. */
const BUSY_RETRY_MS = 2000
/** 끝낼 때 호스트의 답을 기다리는 시간. launcher가 데몬을 기다리는 10초보다 짧아야 한다. */
const DETACH_MS = 5000
const MAX_SIZE = 1000
/** 호스트 재생 버퍼(512KiB)보다 넉넉하게 읽어 대조한다. */
const COMPARE_BYTES = 1024 * 1024
const REPLAY_TRIES = 5
const SAVE_RETRY_MS = 1000
const MAX_TITLE = 200
/** 제목을 계속 바꾸는 프로그램(진행 표시)이 있어 이 간격으로만 알린다. */
const TITLE_MS = 1000
/** 상태를 쏟아 내는 프로그램이 있어도 이 간격으로만 저장하고 알린다. */
const STATUS_MS = 100
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export class SessionManager {
  private readonly entries = new Map<string, Entry>()
  private readonly listeners = new Set<() => void>()
  private changeTimer: NodeJS.Timeout | undefined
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
      if (entry?.held) entry.held.data.push(data)
      else if (entry?.batch) entry.batch.push(data)
      else if (entry) {
        entry.batch = [data]
        setImmediate(() => this.flush(entry))
      }
    })
    host.on('exit', (ptyId, code) => {
      const entry = this.byPty(ptyId)
      if (entry?.held) entry.held.exitCode = code
      else if (entry) {
        this.flush(entry)
        this.exited(entry, code)
      }
    })
  }

  /** 모아 둔 출력을 처리한다. 크기 변경·종료·스냅샷처럼 순서가 중요한 일 앞에서 먼저 부른다. */
  private flush(entry: Entry): void {
    const { batch } = entry
    delete entry.batch
    if (batch && this.entries.get(entry.saved.id) === entry) this.output(entry, Buffer.concat(batch))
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
    try {
      mkdirSync(join(opts.dir, 'sessions'), { recursive: true, mode: 0o700 })
      await manager.restore()
      return manager
    } catch (e) {
      manager.destroy()
      throw e
    }
  }

  list(): SessionInfo[] {
    return [...this.entries.values()].map(info)
  }

  /** 목록이나 제목이 바뀌면 부른다. 돌려준 함수로 그만둔다. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private changed(delay = 0): void {
    if (delay && this.changeTimer) return
    clearTimeout(this.changeTimer)
    this.changeTimer = setTimeout(() => {
      this.changeTimer = undefined
      for (const listener of this.listeners) listener()
    }, delay)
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
    const entry = this.add(saved, new Screen(opts.cols, opts.rows), this.openLog(saved.id))
    if (process.platform === 'win32') entry.startupDa1 = new StartupDa1()
    this.answerQueries(entry)
    const { conptyDllPath } = this.opts
    try {
      this.save(entry)
      entry.log?.appendResize(opts.cols, opts.rows)
      const { pid } = await this.host.call<{ pid: number }>({
        op: 'spawn',
        ptyId: saved.ptyId,
        file: shell.file,
        args: shell.args,
        cwd: opts.cwd,
        env: Object.entries(shellEnv()),
        cols: opts.cols,
        rows: opts.rows,
        meta: JSON.stringify(meta(saved)),
        ...(conptyDllPath ? { conptyDllPath } : {}),
      })
      saved.pid = pid
    } catch (e) {
      await this.remove(entry)
      throw e
    }
    this.update(entry)
    return info(entry)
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
      this.flush(entry)
      Object.assign(entry.saved, { cols, rows })
      this.record(entry, (log) => log.appendResize(cols, rows))
      entry.screen.resize(cols, rows)
      this.update(entry)
      this.notify(entry, (sink) => sink.resize(cols, rows))
    })
  }

  /** 스냅샷을 먼저 한 번, 그 뒤의 출력을 빠짐없이 한 번씩 준다. 돌려준 함수로 뗀다. */
  async attach(id: string, sink: SessionSink): Promise<() => void> {
    const entry = this.get(id)
    this.flush(entry)
    const viewer: Viewer = { sink, waiting: [] }
    // 이미 끝난 셸이면 끝났다는 알림이 다시 오지 않는다.
    const { alive, exitCode } = entry.saved
    if (!alive) viewer.waiting!.push((s) => s.exit(exitCode))
    entry.viewers.add(viewer)
    const snapshot = await entry.screen.snapshot()
    const detach = () => void entry.viewers.delete(viewer)
    const missed = viewer.waiting!
    delete viewer.waiting
    // 기다리는 사이에 세션이 닫혔어도 끝까지 알린다. 오류를 낸 화면에는 더 주지 않는다.
    const events = [(s: SessionSink) => s.snapshot(snapshot), ...missed]
    events.every((event) => this.deliver(entry, viewer, event))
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
    this.flush(entry)
    if (entry.saved.alive) this.exited(entry, undefined)
    await this.remove(entry)
  }

  /**
   * 보낸 입력을 호스트가 모두 받은 뒤에 연결을 끊는다. 터미널은 계속 산다.
   * 그냥 끊으면 호스트가 아직 읽지 않은 입력을 버릴 수 있다. 호스트는 명령을 순서대로 처리하므로 답이 오면 다 받은 것이다.
   */
  async detach(): Promise<void> {
    // 호스트는 답한 뒤 연결을 닫는다. 호스트를 잃은 것으로 보지 않는다.
    this.host.off('close', this.lost)
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      this.host.call({ op: 'detach' }).catch(() => undefined),
      new Promise((r) => (timer = setTimeout(r, DETACH_MS))),
    ])
    clearTimeout(timer)
    this.destroy()
  }

  /** 호스트와의 연결만 바로 끊는다. 터미널은 계속 산다. */
  destroy(): void {
    this.host.off('close', this.lost)
    this.host.destroy()
    clearTimeout(this.changeTimer)
    this.listeners.clear()
    for (const entry of this.entries.values()) {
      this.flush(entry)
      clearTimeout(entry.retry)
      clearTimeout(entry.statusTimer)
      entry.screen.dispose()
    }
    this.entries.clear()
  }

  private async restore(): Promise<void> {
    const { hello } = this.host
    const plan = planRestore(loadSessions(join(this.opts.dir, 'sessions')), hello)
    for (const saved of plan.done) {
      const entry = this.reopen(saved)
      if (entry.saved.gap !== saved.gap) this.update(entry)
    }
    for (const saved of plan.lost) this.update(this.reopen({ ...saved, alive: false, gap: true }))
    for (const { saved, exitCode } of plan.exited) {
      const entry = this.reopen(saved)
      // 재개하면 호스트가 끝난 셸의 재생 버퍼를 지우므로 먼저 받는다.
      const { replay, truncated } = await this.replay(entry)
      this.join(entry, { replay, truncated })
      this.exited(entry, exitCode)
    }
    const live = [
      ...plan.live.map(({ saved, shell }) => this.reattach(saved, shell)),
      ...plan.unknown.map((shell) => this.reattach(this.adopt(shell), shell)),
    ]
    await this.host.call({ op: 'resumeStream' })
    await Promise.all(live.map((entry) => this.catchUp(entry)))
  }

  private reopen(saved: SavedSession): Entry {
    try {
      const log = this.openLog(saved.id)
      const entry = this.add(
        { ...saved, gap: saved.gap || log.damaged },
        Screen.from(log.load(), saved, saved.status),
        log,
      )
      // 저장된 크기는 마지막 크기라서, 처음 크기도 기록에 남긴다.
      if (log.isNew) this.record(entry, () => log.appendResize(saved.cols, saved.rows))
      return entry
    } catch (e) {
      // 파일 하나가 깨졌다고 데몬 전체가 멈추면 안 된다. 파일은 그대로 두고 기록 없이 계속한다.
      console.error(`터미널 기록을 열지 못했다: ${(e as NodeJS.ErrnoException).code ?? (e as Error).name}`)
      return this.add({ ...saved, gap: true }, new Screen(saved.cols, saved.rows, new AgentStatus(saved.status)))
    }
  }

  private openLog(id: string): SessionLog {
    return SessionLog.open(this.sessionDir(id), this.opts.writeFile)
  }

  private reattach(saved: SavedSession, shell: HostSession): Entry {
    const { cols, rows, pid, ptyId } = shell
    const { sessionId: _, ...known } = metaOf(shell)
    const details = saved.pid === 0 ? known : {}
    const entry = this.reopen({ ...saved, ...details, pid, ptyId, hostPid: this.host.hello.pid })
    if (cols !== saved.cols || rows !== saved.rows) {
      Object.assign(entry.saved, { cols, rows })
      this.record(entry, (log) => log.appendResize(cols, rows))
      entry.screen.resize(cols, rows)
    }
    entry.held = { data: [] }
    return entry
  }

  /** 기록에 없는 셸도 버려두지 않고 세션으로 삼는다. */
  private adopt(shell: HostSession): SavedSession {
    const { ptyId, cols, rows } = shell
    // 셸이 기억하는 id를 그대로 써야 다음에도 같은 세션으로 맞춰진다. 폴더 이름이 되므로 형식을 확인한다.
    const { sessionId = '' } = metaOf(shell)
    const id = UUID.test(sessionId) && !this.entries.has(sessionId) ? sessionId : randomUUID()
    const details = { pid: 0, ptyId, hostPid: 0, cwd: '', shell: '', createdAt: new Date().toISOString(), cols, rows }
    return { id, ...details, alive: true, gap: true }
  }

  /** 끊긴 동안의 출력을 기록 뒤에 잇고, 모아 둔 출력부터 다시 흘려보낸다. */
  private async catchUp(entry: Entry): Promise<void> {
    const held = entry.held!
    let found = { replay: Buffer.alloc(0), truncated: true }
    for (let i = 0; i < REPLAY_TRIES; i++) {
      const before = held.data.length
      const got = await this.replay(entry)
      // 그사이 출력이 왔으면 재생 버퍼의 끝과 받은 출력의 끝이 다를 수 있다.
      if (held.data.length !== before) continue
      found = got
      break
    }
    delete entry.held
    this.join(entry, { received: Buffer.concat(held.data), ...found })
    // 끊긴 동안의 질의는 물어본 쪽이 이미 포기했을 수 있다. 뒤늦은 답은 셸에 입력으로 들어간다.
    this.answerQueries(entry)
    if (held.exitCode !== undefined) this.exited(entry, held.exitCode)
  }

  private async replay(entry: Entry): Promise<{ replay: Buffer<ArrayBuffer>; truncated: boolean }> {
    const { dataBase64, truncated } = await this.host.call<{ dataBase64: string; truncated: boolean }>({
      op: 'getReplayBuffer',
      ptyId: entry.saved.ptyId,
    })
    return { replay: Buffer.from(dataBase64, 'base64'), truncated }
  }

  private join(entry: Entry, from: { received?: Buffer; replay: Buffer; truncated: boolean }): void {
    const { gap, rest } = recover({ log: entry.log?.tail(COMPARE_BYTES) ?? Buffer.alloc(0), ...from })
    if (gap) entry.saved.gap = true
    if (rest.length) this.output(entry, rest)
    this.update(entry)
  }

  private add(saved: SavedSession, screen: Screen, log?: SessionLog): Entry {
    const entry: Entry = { saved, screen, agent: screen.status.current, viewers: new Set(), ...(log ? { log } : {}) }
    this.entries.set(saved.id, entry)
    screen.onTitle((title) => {
      entry.title = title.slice(0, MAX_TITLE)
      this.changed(TITLE_MS)
    })
    screen.onAgent((agent) => this.agentChanged(entry, agent))
    return entry
  }

  private agentChanged(entry: Entry, agent: AgentState | undefined): void {
    const { saved, screen } = entry
    const status = screen.status.saved
    if (!saved.alive || JSON.stringify(status) === JSON.stringify(saved.status)) return
    entry.agent = agent
    saved.status = status
    // 저장하기 전에 데몬이 죽어도 기록에서 다시 읽는다.
    entry.statusTimer ??= setTimeout(() => {
      entry.statusTimer = undefined
      this.update(entry)
    }, STATUS_MS)
  }

  private output(entry: Entry, data: Buffer): void {
    // 기록은 받은 그대로 남긴다. 호스트의 재생 버퍼와 바이트로 맞춰 보기 때문이다.
    this.record(entry, (log) => log.appendOutput(data))
    let shown = data
    if (entry.startupDa1) {
      const { rest, reply } = entry.startupDa1.push(data.toString('latin1'))
      if (reply) this.host.write(entry.saved.ptyId, Buffer.from(reply))
      shown = Buffer.from(rest, 'latin1')
    }
    const text = entry.screen.write(shown).toString('utf8')
    if (text) this.notify(entry, (sink) => sink.data(text))
    if (entry.log?.shouldRotate) this.rotate(entry, entry.log)
  }

  private answerQueries(entry: Entry): void {
    entry.screen.answer((data) => {
      if (entry.saved.alive) this.host.write(entry.saved.ptyId, Buffer.from(data))
    })
  }

  private exited(entry: Entry, code: number | undefined): void {
    if (!entry.saved.alive) return
    entry.saved.alive = false
    // 셸이 끝났으면 그 안의 에이전트도 끝났다.
    delete entry.agent
    delete entry.saved.status
    if (code !== undefined) entry.saved.exitCode = code
    this.update(entry)
    this.notify(entry, (sink) => sink.exit(code))
  }

  private rotate(entry: Entry, log: SessionLog): void {
    const commit = log.beginRotate()
    this.record(entry, () => log.appendCarry(entry.screen.held))
    entry.screen
      .snapshot()
      .then((checkpoint) => {
        if (this.entries.get(entry.saved.id) === entry) commit(checkpoint)
      })
      // 옛 체크포인트와 로그가 그대로 남아 있어 잃은 것은 없다. 다음 세대에서 다시 한다.
      .catch((e: Error) => console.error(`체크포인트를 쓰지 못했다: ${(e as NodeJS.ErrnoException).code ?? e.name}`))
  }

  /** 디스크에 못 써도 터미널은 계속 쓰게 하고, 기록이 빠졌다는 표시만 남긴다. */
  private record(entry: Entry, write: (log: SessionLog) => void): void {
    try {
      if (entry.log) write(entry.log)
    } catch (e) {
      if (entry.saved.gap) return
      console.error(`터미널 기록을 쓰지 못했다: ${(e as NodeJS.ErrnoException).code ?? 'unknown'}`)
      entry.saved.gap = true
      this.update(entry)
    }
  }

  private notify(entry: Entry, event: (sink: SessionSink) => void): void {
    for (const viewer of entry.viewers) {
      if (viewer.waiting) viewer.waiting.push(event)
      else this.deliver(entry, viewer, event)
    }
  }

  /** 오류를 낸 화면은 뗀다. 다른 화면과 부른 쪽은 계속한다. */
  private deliver(entry: Entry, viewer: Viewer, event: (sink: SessionSink) => void): boolean {
    try {
      event(viewer.sink)
      return true
    } catch (e) {
      console.error(`화면 하나를 뗐다: ${(e as Error).name}`)
      entry.viewers.delete(viewer)
      return false
    }
  }

  private async remove(entry: Entry): Promise<void> {
    this.entries.delete(entry.saved.id)
    entry.viewers.clear()
    clearTimeout(entry.retry)
    clearTimeout(entry.statusTimer)
    entry.screen.dispose()
    this.changed()
    await rm(this.sessionDir(entry.saved.id), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }

  private save({ saved }: Entry): void {
    const path = join(this.sessionDir(saved.id), 'session.json')
    const write = this.opts.writeFile ?? writeFile
    write(`${path}.tmp`, JSON.stringify(saved), 'w')
    renameSync(`${path}.tmp`, path)
  }

  /** 저장하지 못하면 될 때까지 다시 한다. 다시 시작했을 때 gap이나 종료 코드를 잊지 않으려는 것이다. */
  private update(entry: Entry): void {
    clearTimeout(entry.retry)
    delete entry.retry
    this.changed()
    try {
      this.save(entry)
    } catch (e) {
      console.error(`세션 정보를 쓰지 못했다: ${(e as NodeJS.ErrnoException).code ?? 'unknown'}`)
      entry.retry = setTimeout(() => this.update(entry), SAVE_RETRY_MS).unref()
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

function meta({ id, cwd, worktreeId, shell, createdAt }: SavedSession): Meta {
  return { sessionId: id, cwd, ...(worktreeId ? { worktreeId } : {}), shell, createdAt }
}

function info({ saved, title, agent }: Entry): SessionInfo {
  const { hostPid: _hostPid, ptyId: _ptyId, status: _status, ...rest } = saved
  return { ...rest, title: title || saved.shell, ...(saved.alive && agent ? { agent } : {}) }
}

function checkSize(cols: number, rows: number): void {
  for (const n of [cols, rows]) {
    if (!Number.isInteger(n) || n < 2 || n > MAX_SIZE) throw new Error(`터미널 크기가 잘못됐다: ${cols}x${rows}`)
  }
}
