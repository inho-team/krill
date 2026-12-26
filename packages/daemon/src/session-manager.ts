import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentState } from '@pitter/protocol'
import { DaemonError } from './errors.js'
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
  /** The window title set by the program. If none, the shell name. */
  title: string
  createdAt: string
  cols: number
  rows: number
  alive: boolean
  exitCode?: number
  /** Some output is missing, or we cannot be sure none is. Once on, it never turns off. */
  gap: boolean
  /** The status reported by the agent running in this terminal. */
  agent?: AgentState
}
/** session.json. It is the same session only if the host PID, ptyId and shell PID all match. */
export type SavedSession = Omit<SessionInfo, 'title' | 'agent'> & {
  hostPid: number
  ptyId: number
  /** Older daemons send out the values in this file as they are. Uses a name other than agent so stale status does not go out. */
  status?: SavedStatus
}

export type SessionSink = {
  snapshot(s: Checkpoint): void
  data(text: string): void
  resize(cols: number, rows: number): void
  exit(code: number | undefined): void
}
/** Whatever arrives before the snapshot is ready is collected in waiting. */
type Viewer = { sink: SessionSink; waiting?: ((sink: SessionSink) => void)[] }
type Entry = {
  saved: SavedSession
  /** Absent if the records cannot be opened. The terminal keeps working without records. */
  log?: SessionLog
  screen: Screen
  title?: string
  agent?: AgentState | undefined
  /** The status changed and will be saved and reported soon. */
  statusTimer?: NodeJS.Timeout | undefined
  /** Some content could not be written to session.json, waiting to write again. */
  retry?: NodeJS.Timeout
  viewers: Set<Viewer>
  startupDa1?: StartupDa1
  /** Output received in this turn. The host sends a few dozen bytes at a time, so it is handled in batches. */
  batch?: Buffer[]
  /** Output and exits that arrive while reattaching. Handled after being joined to the records. */
  held?: { data: Buffer[]; exitCode?: number }
}

export type ManagerOptions = {
  binary: string
  dir: string
  conptyDllPath?: string
  onHostLost(reason: string): void
  /** Changed only by tests, to simulate write failures. */
  writeFile?: WriteFile
}

const HOST_IDLE_MS = 15_000
/** If the previous daemon just died, connections are refused briefly until the host notices the drop. */
const BUSY_RETRY_MS = 2000
/** How long to wait for the host's reply when shutting down. Must be shorter than the 10 seconds the launcher waits for the daemon. */
const DETACH_MS = 5000
const MAX_SIZE = 1000
/** Reads comfortably more than the host's replay buffer (512 KiB) to compare. */
const COMPARE_BYTES = 1024 * 1024
const REPLAY_TRIES = 5
const SAVE_RETRY_MS = 1000
const MAX_TITLE = 200
/** Some programs keep changing the title (progress display), so it is reported only at this interval. */
const TITLE_MS = 1000
/** Even if a program floods status updates, they are saved and reported only at this interval. */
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

  /** Processes the collected output. Called first before anything where order matters, such as resize, exit and snapshot. */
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

  /** Called when the list or a title changes. The returned function stops it. */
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
    // Save first so it can be found again even if we die right after starting the shell. Output may also arrive before the response.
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
      if (e instanceof DaemonError) throw e
      throw new DaemonError('start_failed', (e as Error).message, { cause: e })
    }
    this.update(entry)
    return info(entry)
  }

  write(id: string, data: string): void {
    const { saved } = this.get(id)
    if (!saved.alive) throw new DaemonError('terminal_ended', `The terminal has ended: ${id}`)
    this.host.write(saved.ptyId, Buffer.from(data))
  }

  async resize(id: string, cols: number, rows: number): Promise<void> {
    checkSize(cols, rows)
    const entry = this.get(id)
    if (!entry.saved.alive) return
    // Apply it to the screen and records before the output redrawn at the new size.
    await this.host.call({ op: 'resize', ptyId: entry.saved.ptyId, cols, rows }, () => {
      this.flush(entry)
      Object.assign(entry.saved, { cols, rows })
      this.record(entry, (log) => log.appendResize(cols, rows))
      entry.screen.resize(cols, rows)
      this.update(entry)
      this.notify(entry, (sink) => sink.resize(cols, rows))
    })
  }

  /** Gives the snapshot once first, then all later output exactly once each. The returned function detaches. */
  async attach(id: string, sink: SessionSink): Promise<() => void> {
    const entry = this.get(id)
    this.flush(entry)
    const viewer: Viewer = { sink, waiting: [] }
    // If the shell already ended, the exit notice will not come again.
    const { alive, exitCode } = entry.saved
    if (!alive) viewer.waiting!.push((s) => s.exit(exitCode))
    entry.viewers.add(viewer)
    const snapshot = await entry.screen.snapshot()
    const detach = () => void entry.viewers.delete(viewer)
    const missed = viewer.waiting!
    delete viewer.waiting
    // Report the end even if the session was closed while waiting. A screen that threw an error gets nothing more.
    const events = [(s: SessionSink) => s.snapshot(snapshot), ...missed]
    events.every((event) => this.deliver(entry, viewer, event))
    return detach
  }

  async close(id: string): Promise<void> {
    const entry = this.get(id)
    const { alive, ptyId, pid } = entry.saved
    if (alive) {
      // On Windows, ends even the children in the Job. On other OSes it does nothing.
      await this.host.call({ op: 'terminateJob', ptyId, shellPid: pid })
      await this.host.call({ op: 'dispose', ptyId })
    }
    this.flush(entry)
    if (entry.saved.alive) this.exited(entry, undefined)
    await this.remove(entry)
  }

  /**
   * Disconnects after the host has received all the input sent. The terminals stay alive.
   * Just disconnecting could make the host drop input it has not read yet. The host handles commands in order, so a reply means it has received everything.
   */
  async detach(): Promise<void> {
    // The host closes the connection after replying. This does not count as losing the host.
    this.host.off('close', this.lost)
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      this.host.call({ op: 'detach' }).catch(() => undefined),
      new Promise((r) => (timer = setTimeout(r, DETACH_MS))),
    ])
    clearTimeout(timer)
    this.destroy()
  }

  /** Drops only the connection to the host, right away. The terminals stay alive. */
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
      // On resume the host clears the replay buffer of shells that ended, so fetch it first.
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
      // The saved size is the last one, so record the initial size too.
      if (log.isNew) this.record(entry, () => log.appendResize(saved.cols, saved.rows))
      return entry
    } catch (e) {
      // One corrupt file must not stop the whole daemon. Leave the file as it is and continue without records.
      console.error(`Could not open the terminal records: ${(e as NodeJS.ErrnoException).code ?? (e as Error).name}`)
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

  /** Shells missing from the records are not abandoned but become sessions. */
  private adopt(shell: HostSession): SavedSession {
    const { ptyId, cols, rows } = shell
    // Use the id the shell remembers as is, so it matches the same session next time. It becomes a folder name, so check the format.
    const { sessionId = '' } = metaOf(shell)
    const id = UUID.test(sessionId) && !this.entries.has(sessionId) ? sessionId : randomUUID()
    const details = { pid: 0, ptyId, hostPid: 0, cwd: '', shell: '', createdAt: new Date().toISOString(), cols, rows }
    return { id, ...details, alive: true, gap: true }
  }

  /** Appends output from the disconnected period to the records, then lets output flow again starting with what was collected. */
  private async catchUp(entry: Entry): Promise<void> {
    const held = entry.held!
    let found = { replay: Buffer.alloc(0), truncated: true }
    for (let i = 0; i < REPLAY_TRIES; i++) {
      const before = held.data.length
      const got = await this.replay(entry)
      // If output arrived meanwhile, the end of the replay buffer may differ from the end of the received output.
      if (held.data.length !== before) continue
      found = got
      break
    }
    delete entry.held
    this.join(entry, { received: Buffer.concat(held.data), ...found })
    // Whoever sent a query while we were disconnected may have given up already. A late answer would go into the shell as input.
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
    // Even if the daemon dies before saving, it is read again from the records.
    entry.statusTimer ??= setTimeout(() => {
      entry.statusTimer = undefined
      this.update(entry)
    }, STATUS_MS)
  }

  private output(entry: Entry, data: Buffer): void {
    // Records are kept exactly as received, because they are compared byte for byte with the host's replay buffer.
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
    // If the shell ended, the agent inside it ended too.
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
      // The old checkpoint and log are still there, so nothing is lost. It is tried again at the next generation.
      .catch((e: Error) =>
        console.error(`Could not write the checkpoint: ${(e as NodeJS.ErrnoException).code ?? e.name}`),
      )
  }

  /** Even if writing to disk fails, the terminal keeps working and only a mark that records are missing is left. */
  private record(entry: Entry, write: (log: SessionLog) => void): void {
    try {
      if (entry.log) write(entry.log)
    } catch (e) {
      if (entry.saved.gap) return
      console.error(`Could not write the terminal records: ${(e as NodeJS.ErrnoException).code ?? 'unknown'}`)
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

  /** Detaches a screen that threw an error. Other screens and the caller continue. */
  private deliver(entry: Entry, viewer: Viewer, event: (sink: SessionSink) => void): boolean {
    try {
      event(viewer.sink)
      return true
    } catch (e) {
      console.error(`Detached a screen: ${(e as Error).name}`)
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

  /** If saving fails, retries until it works, so that a restart does not forget the gap or the exit code. */
  private update(entry: Entry): void {
    clearTimeout(entry.retry)
    delete entry.retry
    this.changed()
    try {
      this.save(entry)
    } catch (e) {
      console.error(`Could not write the session information: ${(e as NodeJS.ErrnoException).code ?? 'unknown'}`)
      entry.retry = setTimeout(() => this.update(entry), SAVE_RETRY_MS).unref()
    }
  }

  private get(id: string): Entry {
    const entry = this.entries.get(id)
    if (!entry) throw new DaemonError('terminal_gone', `No such session: ${id}`)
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
    if (!Number.isInteger(n) || n < 2 || n > MAX_SIZE)
      throw new DaemonError('bad_size', `Invalid terminal size: ${cols}x${rows}`)
  }
}
