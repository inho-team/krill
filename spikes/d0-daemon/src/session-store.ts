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
  /** Part of the output while there was no daemon is missing, or it cannot be certain that none is. */
  gap: boolean
  systemConpty?: boolean
}
type Saved = { id: string; hostPid: number; ptyId: number; pid: number; cols: number; rows: number }
type Entry = Saved & { state: Session; terminal: HeadlessTerminal; startupDa1?: StartupDa1 }

const COLS = 120
const ROWS = 30
const SCROLLBACK = 5000
const HOST_IDLE_MS = 15_000
/** If the previous daemon has just died, attaching is refused briefly until the host notices the drop. */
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
    // Output may come before the creation response, so make the place in advance.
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
        // With 'system', it uses the one built into Windows, not even the conpty.dll next to the host.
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

  /** Screen text including scrollback. Lines wrapped by width are joined into one. */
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
      // On Windows, ends the children in the Job too. On other OSes it does nothing.
      await this.host.call({ op: 'terminateJob', ptyId: entry.ptyId, shellPid: entry.pid })
      await this.host.call({ op: 'dispose', ptyId: entry.ptyId })
    }
    this.entries.delete(id)
    entry.terminal.dispose()
    this.save()
  }

  /** Ends all remaining shells and stops the host. For cleaning up tests. */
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
        // The host died or the record of ending was deleted (5 minutes). It is unknown whether all of the last output was received.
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
    // The log is kept exactly as received, because it is matched byte by byte against the replay buffer.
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
    if (!entry) throw new Error(`no such session: ${id}`)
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
