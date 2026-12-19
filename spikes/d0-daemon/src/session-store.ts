import { randomUUID } from 'node:crypto'
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import xterm from '@xterm/headless'
import type { Terminal as HeadlessTerminal } from '@xterm/headless'
import { HostClient, HostRefused } from './host-client.js'
import { startHost } from './host-process.js'
import { matchSession } from './match-session.js'
import { resumeFrom } from './resume.js'
import { StartupDa1 } from './startup-da1.js'

export type Session = {
  id: string
  pid: number
  alive: boolean
  exitCode?: number
  /** 데몬이 없던 동안의 출력 일부가 빠졌거나, 빠지지 않았다고 확신할 수 없다. */
  gap: boolean
  systemConpty?: boolean
}
type Saved = { id: string; hostPid: number; ptyId: number; pid: number; cols: number; rows: number }
type Entry = Saved & { state: Session; terminal: HeadlessTerminal; startupDa1?: StartupDa1 }

const COLS = 120
const ROWS = 30
const SCROLLBACK = 5000
const HOST_IDLE_MS = 15_000
/** 앞 데몬이 방금 죽었으면 호스트가 끊김을 알아챌 때까지 잠깐 거절된다. */
const BUSY_RETRY_MS = 2000

export class SessionStore {
  private readonly entries = new Map<string, Entry>()
  private nextPtyId: number

  private constructor(
    private readonly dir: string,
    private readonly host: HostClient,
    readonly hostPid: number,
    private readonly conptyDllPath: string | undefined,
  ) {
    this.nextPtyId = host.hello.nextPtyId
    host.on('data', (ptyId, data) => {
      const entry = this.byPty(ptyId)
      if (entry) this.output(entry, data)
    })
    host.on('exit', (ptyId, exitCode) => {
      const entry = this.byPty(ptyId)
      if (entry) Object.assign(entry.state, { alive: false, exitCode })
    })
  }

  static async open(opts: { binary: string; dir: string; conptyDllPath?: string }): Promise<SessionStore> {
    const { endpoint, tokenPath, pid } = await startHost({ ...opts, idleTimeoutMs: HOST_IDLE_MS })
    const until = Date.now() + BUSY_RETRY_MS
    let host: HostClient | undefined
    while (!host) {
      try {
        host = await HostClient.connect({ endpoint, tokenPath, startBuffered: true })
      } catch (e) {
        if (!(e instanceof HostRefused) || Date.now() > until) throw e
        await new Promise((r) => setTimeout(r, 50))
      }
    }
    const store = new SessionStore(opts.dir, host, pid, opts.conptyDllPath)
    await store.restore()
    return store
  }

  list(): Session[] {
    return [...this.entries.values()].map((e) => ({ ...e.state }))
  }

  onHostLost(callback: (reason: string) => void): void {
    this.host.on('close', callback)
  }

  async create(opts: { file: string; args: string[]; cwd: string }): Promise<Session> {
    const id = randomUUID()
    const ptyId = this.nextPtyId++
    // 출력이 생성 응답보다 먼저 올 수 있어 자리를 미리 만든다.
    const entry = this.add({ id, hostPid: this.hostPid, ptyId, pid: 0, cols: COLS, rows: ROWS }, { alive: true, gap: false })
    if (process.platform === 'win32') entry.startupDa1 = new StartupDa1()
    try {
      const reply = await this.host.call({
        op: 'spawn',
        ptyId,
        ...opts,
        env: Object.entries({ ...process.env, TERM: 'xterm-256color' }),
        cols: COLS,
        rows: ROWS,
        meta: JSON.stringify({ sessionId: id }),
        // 'system'이면 호스트 옆의 conpty.dll도 쓰지 않고 Windows 내장 것을 쓴다.
        ...(this.conptyDllPath === 'system'
          ? { preferSystemConpty: true }
          : this.conptyDllPath
            ? { conptyDllPath: this.conptyDllPath }
            : {}),
      })
      entry.pid = entry.state.pid = reply.pid
      entry.state.systemConpty = reply.usesSystemConpty
    } catch (e) {
      this.entries.delete(id)
      throw e
    }
    this.save()
    return { ...entry.state }
  }

  write(id: string, text: string): void {
    this.host.write(this.get(id).ptyId, Buffer.from(text))
  }

  /** 스크롤백까지 화면 글자. 폭 때문에 꺾인 줄은 하나로 잇는다. */
  async screen(id: string): Promise<string> {
    const { terminal } = this.get(id)
    await new Promise<void>((r) => terminal.write('', r))
    const buffer = terminal.buffer.active
    let text = ''
    for (let y = 0; y < buffer.length; y++) {
      const line = buffer.getLine(y)!
      const wraps = buffer.getLine(y + 1)?.isWrapped ?? false
      if (y > 0 && !line.isWrapped) text += '\n'
      text += line.translateToString(!wraps)
    }
    return text.trimEnd()
  }

  async jobPids(id: string): Promise<number[]> {
    return (await this.host.call({ op: 'listJobPids', ptyId: this.get(id).ptyId })).pids ?? []
  }

  async close(id: string): Promise<void> {
    const entry = this.get(id)
    if (entry.state.alive) {
      // Windows에서는 Job에 든 자식까지 끝낸다. 다른 OS에서는 아무 일도 하지 않는다.
      await this.host.call({ op: 'terminateJob', ptyId: entry.ptyId, shellPid: entry.pid })
      await this.host.call({ op: 'dispose', ptyId: entry.ptyId })
    }
    this.entries.delete(id)
    entry.terminal.dispose()
    this.save()
  }

  /** 남은 셸을 모두 끝내고 호스트를 끈다. 시험 정리용. */
  async shutdownHost(): Promise<void> {
    await this.host.call({ op: 'shutdown' })
  }

  destroy(): void {
    this.host.destroy()
  }

  private async restore(): Promise<void> {
    const { sessions, exitedSessions } = this.host.hello
    for (const saved of this.load()) {
      const live = matchSession(saved, sessions, this.hostPid)
      const exited =
        saved.hostPid === this.hostPid ? exitedSessions.find((s) => s.ptyId === saved.ptyId) : undefined
      const entry = this.add(
        { ...saved, ...(live ? { cols: live.cols, rows: live.rows } : {}) },
        { alive: live?.isAlive ?? false, gap: false, ...(exited ? { exitCode: exited.exitCode } : {}) },
      )
      const log = this.readLog(saved.id)
      entry.terminal.write(log)
      if (!live && !exited) {
        // 호스트가 죽었거나 끝난 기록이 지워졌다(5분). 마지막 출력을 다 받았는지 알 수 없다.
        entry.state.gap = true
        continue
      }
      const replay = await this.host.call({ op: 'getReplayBuffer', ptyId: saved.ptyId })
      const { gap, rest } = resumeFrom(log, Buffer.from(replay.dataBase64, 'base64'), replay.truncated)
      entry.state.gap = gap
      if (rest.length) this.output(entry, rest)
    }
    await this.host.call({ op: 'resumeStream' })
  }

  private add(saved: Saved, state: Omit<Session, 'id' | 'pid'>): Entry {
    const terminal = new xterm.Terminal({
      cols: saved.cols,
      rows: saved.rows,
      scrollback: SCROLLBACK,
      allowProposedApi: true,
    })
    const entry: Entry = { ...saved, terminal, state: { id: saved.id, pid: saved.pid, ...state } }
    this.entries.set(saved.id, entry)
    return entry
  }

  private output(entry: Entry, data: Buffer): void {
    // 기록은 받은 그대로 남긴다. 재생 버퍼와 바이트로 맞춰 보기 때문이다.
    appendFileSync(this.logPath(entry.id), data, { mode: 0o600 })
    if (!entry.startupDa1) {
      entry.terminal.write(data)
      return
    }
    const { rest, reply } = entry.startupDa1.push(data.toString('latin1'))
    if (reply) this.host.write(entry.ptyId, Buffer.from(reply))
    entry.terminal.write(Buffer.from(rest, 'latin1'))
  }

  private get(id: string): Entry {
    const entry = this.entries.get(id)
    if (!entry) throw new Error(`세션이 없다: ${id}`)
    return entry
  }

  private byPty(ptyId: number): Entry | undefined {
    return [...this.entries.values()].find((e) => e.ptyId === ptyId)
  }

  private logPath(id: string): string {
    return join(this.dir, `${id}.log`)
  }

  private readLog(id: string): Buffer {
    return readIfExists(this.logPath(id)) ?? Buffer.alloc(0)
  }

  private load(): Saved[] {
    const raw = readIfExists(join(this.dir, 'sessions.json'))
    return raw ? (JSON.parse(raw.toString('utf8')) as Saved[]) : []
  }

  private save(): void {
    const path = join(this.dir, 'sessions.json')
    const saved = [...this.entries.values()].map(({ id, hostPid, ptyId, pid, cols, rows }) => ({
      id,
      hostPid,
      ptyId,
      pid,
      cols,
      rows,
    }))
    writeFileSync(`${path}.tmp`, JSON.stringify(saved), { mode: 0o600 })
    renameSync(`${path}.tmp`, path)
  }
}

function readIfExists(path: string): Buffer | undefined {
  try {
    return readFileSync(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}
