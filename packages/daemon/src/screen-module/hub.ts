import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { join, resolve } from 'node:path'
import { DEVICE_FRAME_HEADER, decodeDeviceFrame, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import * as z from 'zod'
import { Lag } from './lag.js'
import { encodeWire, WireReader, type WireKind } from './wire.js'

/** If even the fastest screen falls behind by more than this, the app drops frames before encoding. */
const HOLD_OVER = 15
/** If one screen falls behind by more than this, only that screen is paused. */
const PAUSE_OVER = 45
/** Resumes once it drops to this or below. */
const RESUME_AT = 5
const MAX_DEATHS = 3
const CLOSED = 1001
/** macOS sockaddr_un limit (104 bytes, including the trailing NUL). */
const MAX_SOCKET_PATH = 103

const Auth = z.object({ type: z.literal('auth'), token: z.string() })
const Hello = z.object({
  type: z.literal('hello'),
  v: z.literal(1),
  screen: z.boolean(),
  input: z.boolean(),
  width: z.number().int().min(0),
  height: z.number().int().min(0),
})
type Hello = z.infer<typeof Hello>

type ToApp =
  Exclude<ScreenInput, { type: 'ack' }> | { type: 'start' | 'keyframe' | 'request' } | { type: 'hold'; on: boolean }

/**
 * Starts and ends the screen app. Both must limit their own time and always finish.
 * stop waits until no app remains, and succeeds even if none is running.
 */
export type ScreenLauncher = { start(): Promise<void>; stop(): Promise<void> }
export type Viewer = { send(data: Uint8Array | ScreenStatus): void; close(code: number): void }
export type ScreenPermission = { screen: boolean; input: boolean }

export type ScreenHubOptions = {
  dir: string
  launcher: ScreenLauncher
  /** Logs only state changes and error codes. Tokens, input and frames are not passed on. */
  log(line: string): void
  /** Called each time the app reports its permissions. */
  onPermission?(p: ScreenPermission): void
  /** From the last screen closing until the app is ended. */
  idleMs?: number
  /** From the app dying until it is started again. */
  restartMs?: number
  /** Until the started app sends hello. */
  connectMs?: number
  /** Until the connecting side sends the token. */
  authMs?: number
  /** Minimum interval between `keyframe` requests. */
  keyframeMs?: number
  /** Dying three times within this stops it. */
  deathWindowMs?: number
  /** If an ack is later than the round-trip time by more than this, the screen counts as behind. On slow networks this triggers before the frame count. */
  holdMs?: number
  /**
   * While paused, if acks from a screen that has almost caught up stop for this long (on slow networks, twice the time to send one frame), stop waiting.
   * If the decoder is holding a few frames, no ack comes until the next frame is sent.
   */
  drainMs?: number
  /** How long to remember the round-trip time. If it grows while viewing, we follow within twice this time. */
  tripWindowMs?: number
}

const DEFAULTS = {
  idleMs: 60_000,
  restartMs: 1000,
  connectMs: 10_000,
  authMs: 2000,
  keyframeMs: 500,
  deathWindowMs: 60_000,
  holdMs: 100,
  drainMs: 150,
  tripWindowMs: 2500,
}

/** One launch of the app. Discarded when it ends and created anew. */
type Run = {
  /** Cleared after being used once for authentication. */
  token: string | undefined
  socket?: Socket
  hello?: Hello
  started: boolean
  held: boolean
  drainTimer?: NodeJS.Timeout
  config?: Buffer
  connectTimer?: NodeJS.Timeout
  keyframeAt: number
  keyframeTimer?: NodeJS.Timeout
}

type Watching = {
  viewer: Viewer
  /** The last reported state. The same one is not sent again. */
  status?: string
  /** The last configuration sent (kind 2). */
  config?: Buffer
  /** Count of kinds 3 and 4 over the whole connection. Keeps counting even if the app restarts. */
  sent: number
  acked: number
  /** Frames not yet acked and how late they are. */
  lag: Lag
  paused: boolean
  waitingKey: boolean
}

type Ask = { ok(p: ScreenPermission): void; fail(e: Error): void }

/** The address the screen app connects back to. */
export function screenEndpoint(dir: string): string {
  const full = resolve(dir)
  if (process.platform === 'win32')
    return `\\\\.\\pipe\\krill-screen-${createHash('sha256').update(full).digest('hex').slice(0, 12)}`
  const path = join(full, 'screen.sock')
  const bytes = Buffer.byteLength(path)
  if (bytes > MAX_SOCKET_PATH) throw new Error(`Screen socket path too long (${bytes} bytes, max ${MAX_SOCKET_PATH})`)
  return path
}

/** Manages the lifetime of one screen app and distributes the frames it sends to several screens. */
export class ScreenHub {
  private readonly o: ScreenHubOptions & typeof DEFAULTS
  private readonly tokenPath: string
  private readonly sockets = new Set<Socket>()
  private readonly watching = new Set<Watching>()
  private asks: Ask[] = []
  private server: Server | undefined
  private run: Run | undefined
  private deaths: number[] = []
  private failed = false
  private closed = false
  private idleTimer: NodeJS.Timeout | undefined
  private restartTimer: NodeJS.Timeout | undefined
  /** Calls the launcher's start and stop one after another so they never overlap. */
  private ops: Promise<void> = Promise.resolve()

  constructor(opts: ScreenHubOptions) {
    this.o = { ...DEFAULTS, ...opts }
    this.tokenPath = join(resolve(opts.dir), 'screen-token')
  }

  async listen(): Promise<void> {
    const endpoint = screenEndpoint(this.o.dir)
    mkdirSync(this.o.dir, { recursive: true, mode: 0o700 })
    if (process.platform !== 'win32') removeSocket(endpoint)
    const server = createServer((socket) => this.accept(socket))
    await new Promise<void>((ok, fail) => server.once('error', fail).listen(endpoint, ok))
    server.on('error', (e) => this.o.log(`Screen socket error: ${errorCode(e)}`))
    if (process.platform !== 'win32') chmodSync(endpoint, 0o600)
    this.server = server
  }

  add(viewer: Viewer): { input(i: ScreenInput): void; remove(): void } {
    if (this.closed) {
      viewer.close(CLOSED)
      return { input: () => undefined, remove: () => undefined }
    }
    const alone = this.watching.size === 0
    const w: Watching = {
      viewer,
      sent: 0,
      acked: 0,
      lag: new Lag(this.o.tripWindowMs),
      paused: false,
      waitingKey: true,
    }
    this.watching.add(w)
    // The macOS permission check can return an old value inside a running app. Restart it to check, as long as that does not cut off anyone viewing.
    const hello = this.run?.hello
    this.ensureRun(hello !== undefined && (!hello.screen || (alone && !hello.input)))
    this.showStatus()
    const run = this.run
    if (run?.hello?.screen) {
      if (run.started) {
        this.sendConfig(run, w)
        this.updateHold(run)
        this.requestKeyframe(run)
      } else this.startCapture(run)
    }
    return { input: (i) => this.input(w, i), remove: () => this.remove(w) }
  }

  /** Checks the permissions afresh and has macOS ask for any that are missing. Does not wait for the user's answer. */
  askPermission(): Promise<ScreenPermission> {
    if (this.closed) return Promise.reject(new Error('The screen app is not available: the daemon is closed'))
    const hello = this.run?.hello
    if (hello?.screen && hello.input) return Promise.resolve({ screen: true, input: true })
    return new Promise((ok, fail) => {
      this.asks.push({ ok, fail })
      this.ensureRun(hello !== undefined)
      this.showStatus()
    })
  }

  /** Closes all screens and ends the app. From the moment of the call, no input reaches the app. `add` can be called again later. */
  async stop(code: number): Promise<void> {
    const gone = [...this.watching]
    this.watching.clear()
    clearTimeout(this.idleTimer)
    clearTimeout(this.restartTimer)
    this.restartTimer = undefined
    this.forgetDeaths()
    this.endRun()
    this.failAsks('Stopped the screen app')
    for (const w of gone) w.viewer.close(code)
    await this.ops
  }

  async close(): Promise<void> {
    this.closed = true
    const server = this.server
    this.server = undefined
    const closed = server && new Promise<void>((r) => server.close(() => r()))
    const stopped = this.stop(CLOSED)
    for (const socket of this.sockets) socket.destroy()
    await Promise.all([closed, stopped])
  }

  // ── App lifetime ──

  private get wanted(): boolean {
    return this.watching.size > 0 || this.asks.length > 0
  }

  /** Makes the app run, or start soon. If fresh, discards the running app and starts a new one (not counted as a death). */
  private ensureRun(fresh: boolean): void {
    clearTimeout(this.idleTimer)
    if (this.failed) this.forgetDeaths()
    if (fresh) this.endRun()
    if (!this.run && !this.restartTimer) this.launch()
  }

  private launch(): void {
    const run: Run = { token: randomBytes(32).toString('hex'), started: false, held: false, keyframeAt: -Infinity }
    this.run = run
    const arm = () => {
      clearTimeout(run.connectTimer)
      run.connectTimer = setTimeout(() => this.died(run, 'connect_timeout'), this.o.connectMs)
    }
    arm()
    this.enqueue(async () => {
      if (this.run !== run) return
      arm() // start timing without the wait for the previous app to end
      try {
        removeFile(this.tokenPath)
        writeFileSync(this.tokenPath, run.token!, { mode: 0o600, flag: 'wx' })
        this.o.log('Starting the screen app')
        await this.o.launcher.start()
      } catch (e) {
        this.died(run, errorCode(e))
      }
    })
  }

  /** Discards the app. It ends on its own when the socket closes, and the launcher ends it if it remains. */
  private endRun(): void {
    const run = this.run
    if (!run) return
    this.run = undefined
    run.token = undefined
    clearTimeout(run.connectTimer)
    clearTimeout(run.keyframeTimer)
    clearTimeout(run.drainTimer)
    run.socket?.destroy()
    this.forgetToken()
    for (const w of this.watching) w.waitingKey = true
    this.enqueue(async () => {
      try {
        await this.o.launcher.stop()
      } catch (e) {
        this.o.log(`Could not end the screen app: ${errorCode(e)}`)
      }
    })
  }

  private died(run: Run, code: string): void {
    if (this.run !== run) return
    this.o.log(`The screen app disconnected: ${code}`)
    this.endRun()
    const now = performance.now()
    this.deaths = [...this.deaths.filter((at) => now - at < this.o.deathWindowMs), now]
    if (!this.wanted) return
    if (this.deaths.length >= MAX_DEATHS) {
      this.failed = true
      this.o.log('The screen app keeps disconnecting, stopping: helper_failed')
      this.failAsks('The screen app keeps disconnecting')
    } else {
      this.restartTimer = setTimeout(() => {
        this.restartTimer = undefined
        if (this.wanted) this.launch()
      }, this.o.restartMs)
    }
    this.showStatus()
  }

  private forgetDeaths(): void {
    this.failed = false
    this.deaths = []
  }

  private endWhenIdle(): void {
    clearTimeout(this.idleTimer)
    if (this.wanted) return
    this.idleTimer = setTimeout(() => {
      if (this.run) this.o.log('No screen is viewing, ending the screen app')
      this.endRun()
    }, this.o.idleMs)
  }

  private enqueue(task: () => Promise<void>): void {
    this.ops = this.ops.then(task)
  }

  private failAsks(reason: string): void {
    for (const ask of this.asks.splice(0)) ask.fail(new Error(reason))
  }

  private forgetToken(): void {
    try {
      removeFile(this.tokenPath)
    } catch (e) {
      this.o.log(`Could not delete the screen token file: ${errorCode(e)}`)
    }
  }

  // ── App socket ──

  private accept(socket: Socket): void {
    this.sockets.add(socket)
    const reader = new WireReader()
    const authTimer = setTimeout(() => socket.destroy(), this.o.authMs)
    /** Present only after authentication. */
    let run: Run | undefined
    const end = (code: string) => {
      clearTimeout(authTimer)
      socket.destroy()
      if (run) this.died(run, code)
    }
    socket.on('error', (e) => end(errorCode(e)))
    socket.on('close', () => {
      this.sockets.delete(socket)
      end('closed')
    })
    socket.on('data', (chunk) => {
      try {
        for (const { kind, body } of reader.push(chunk)) {
          if (socket.destroyed) return
          if (run) {
            this.receive(run, kind, body)
            continue
          }
          run = this.authenticate(socket, kind, body)
          if (!run) return end('unauthorized')
          clearTimeout(authTimer)
        }
      } catch {
        // The error text may contain received content, so it is not logged.
        end('bad_packet')
      }
    })
  }

  private authenticate(socket: Socket, kind: WireKind, body: Buffer): Run | undefined {
    const run = this.run
    if (!run?.token || kind !== 1) return undefined
    if (!sameSecret(Auth.parse(parseJson(body)).token, run.token)) return undefined
    run.token = undefined
    run.socket = socket
    this.forgetToken()
    return run
  }

  private receive(run: Run, kind: WireKind, body: Buffer): void {
    if (kind === 2) this.frame(run, body)
    else this.greet(run, Hello.parse(parseJson(body)))
  }

  private greet(run: Run, hello: Hello): void {
    clearTimeout(run.connectTimer)
    const first = !run.hello
    run.hello = hello
    const permission = { screen: hello.screen, input: hello.input }
    if (first) this.o.log(`The screen app connected: screen recording ${hello.screen}, input ${hello.input}`)
    try {
      this.o.onPermission?.(permission)
    } catch (e) {
      this.o.log(`Could not save the permission state: ${errorCode(e)}`)
    }
    if (hello.screen && this.watching.size > 0) this.startCapture(run)
    this.showStatus()
    const asks = this.asks.splice(0)
    if (asks.length === 0) return
    if (!hello.screen || !hello.input) this.tell(run, { type: 'request' })
    for (const ask of asks) ask.ok(permission)
    this.endWhenIdle()
  }

  private tell(run: Run, message: ToApp): void {
    run.socket?.write(encodeWire(1, Buffer.from(JSON.stringify(message))))
  }

  /** After `start`, the app sends a configuration and a keyframe as the first frame. */
  private startCapture(run: Run): void {
    if (run.started) return
    run.started = true
    this.tell(run, { type: 'start' })
  }

  // ── Screens ──

  private status(): ScreenStatus {
    if (this.failed) return { type: 'status', state: 'error', code: 'helper_failed' }
    const hello = this.run?.hello
    if (!hello) return { type: 'status', state: 'starting' }
    if (!hello.screen) return { type: 'status', state: 'error', code: 'no_screen_permission' }
    // The size of a monitor that is off is unknown. The app wakes it and sends hello again.
    if (hello.width === 0 || hello.height === 0) return { type: 'status', state: 'starting' }
    return { type: 'status', state: 'live', width: hello.width, height: hello.height, canControl: hello.input }
  }

  private showStatus(): void {
    const status = this.status()
    const key = JSON.stringify(status)
    for (const w of this.watching) {
      if (w.status === key) continue
      w.status = key
      w.viewer.send(status)
    }
  }

  private input(w: Watching, i: ScreenInput): void {
    if (!this.watching.has(w)) return
    const run = this.run
    if (i.type !== 'ack') {
      if (run?.hello?.screen && run.hello.input) this.tell(run, i)
      return
    }
    const acked = Math.min(w.sent, Math.max(w.acked, i.frames))
    const count = acked - w.acked
    w.acked = acked
    if (count > 0) {
      w.lag.acked(count, performance.now(), run?.held ?? false)
      if (run?.drainTimer && pending(w) <= RESUME_AT) this.stopDraining(run) // still draining. Measured again below
    }
    const resumed = w.paused && pending(w) <= RESUME_AT
    if (resumed) {
      w.paused = false
      w.waitingKey = true
    }
    if (!run?.started) return
    this.updateHold(run)
    if (resumed) this.requestKeyframe(run)
  }

  private remove(w: Watching): void {
    if (!this.watching.delete(w)) return
    const run = this.run
    if (run?.started) {
      this.tell(run, { type: 'release' })
      this.updateHold(run)
    }
    this.endWhenIdle()
  }

  private frame(run: Run, body: Buffer): void {
    const { kind } = decodeDeviceFrame(new Uint8Array(body.subarray(0, DEVICE_FRAME_HEADER)).buffer)
    if (kind === 1) throw new Error('The screen app sends only H.264')
    if (!run.started) return
    if (kind === 2) {
      run.config = Buffer.from(body) // copy it so the whole received chunk is not kept alive
      for (const w of this.watching) if (!w.paused) this.sendConfig(run, w)
      return
    }
    if (!run.config) throw new Error('A frame arrived before the configuration')
    for (const w of this.watching) {
      if (pending(w) > PAUSE_OVER) w.paused = true
      if (w.paused || (w.waitingKey && kind !== 3)) continue
      this.sendConfig(run, w)
      w.waitingKey = false
      w.sent++
      w.lag.sent(body.length, performance.now())
      w.viewer.send(body)
    }
    this.updateHold(run)
  }

  private sendConfig(run: Run, w: Watching): void {
    if (!run.config || w.config === run.config) return
    w.config = run.config
    w.viewer.send(run.config)
  }

  private updateHold(run: Run): void {
    if (this.watching.size === 0) return
    // Pauses only when even the fastest screen has fallen behind.
    const held = [...this.watching].every((w) => this.behind(w, run.held))
    if (held !== run.held) return this.setHold(run, held)
    const near = this.nearlyDrained()
    if (!held || run.drainTimer || near.length === 0) return
    const quiet = Math.max(this.o.drainMs, ...near.map((w) => w.lag.patienceMs))
    run.drainTimer = setTimeout(() => {
      run.drainTimer = undefined
      const stuck = this.nearlyDrained()
      if (stuck.length === 0) return
      for (const w of stuck) w.lag.stuck(performance.now())
      this.setHold(run, false)
    }, quiet)
  }

  private stopDraining(run: Run): void {
    clearTimeout(run.drainTimer)
    run.drainTimer = undefined
  }

  private setHold(run: Run, on: boolean): void {
    this.stopDraining(run)
    run.held = on
    this.tell(run, { type: 'hold', on })
  }

  private nearlyDrained(): Watching[] {
    return [...this.watching].filter((w) => pending(w) <= RESUME_AT)
  }

  private behind(w: Watching, held: boolean): boolean {
    const n = pending(w)
    const late = w.lag.late(this.o.holdMs, performance.now())
    return held ? n > RESUME_AT || (late && !w.lag.drained) : n > HOLD_OVER || (late && n > RESUME_AT)
  }

  /** Merges requests close together into one. A postponed request is sent only if a screen is still waiting then. */
  private requestKeyframe(run: Run): void {
    if (run.keyframeTimer) return
    const send = () => {
      run.keyframeAt = performance.now()
      this.tell(run, { type: 'keyframe' })
    }
    const wait = run.keyframeAt + this.o.keyframeMs - performance.now()
    if (wait <= 0) return send()
    run.keyframeTimer = setTimeout(() => {
      run.keyframeTimer = undefined
      if ([...this.watching].some((w) => w.waitingKey)) send()
    }, wait)
  }
}

const pending = (w: Watching) => w.sent - w.acked

const parseJson = (body: Buffer): unknown => JSON.parse(body.toString('utf8'))

/** Compares hashes so that timing reveals neither the length nor the content. */
function sameSecret(a: string, b: string): boolean {
  const hash = (s: string) => createHash('sha256').update(s).digest()
  return timingSafeEqual(hash(a), hash(b))
}

/** Error text may contain paths or the user name, so use only the code. */
export const errorCode = (e: unknown): string => String((e as NodeJS.ErrnoException | undefined)?.code ?? 'unknown')

function removeFile(path: string): void {
  try {
    unlinkSync(path)
  } catch (e) {
    if (errorCode(e) !== 'ENOENT') throw e
  }
}

/** Removes the socket left by a daemon that ended abnormally. Files that are not sockets are left alone. */
function removeSocket(path: string): void {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSocket()) unlinkSync(path)
}
