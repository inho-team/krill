import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { join, resolve } from 'node:path'
import { DEVICE_FRAME_HEADER, decodeDeviceFrame, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import * as z from 'zod'
import { Lag } from './lag.js'
import { encodeWire, WireReader, type WireKind } from './wire.js'

/** 가장 빠른 화면도 이만큼 넘게 밀리면 앱이 압축 전에 버린다. */
const HOLD_OVER = 15
/** 한 화면이 이만큼 넘게 밀리면 그 화면만 멈춘다. */
const PAUSE_OVER = 45
/** 이 이하로 내려오면 다시 잇는다. */
const RESUME_AT = 5
const MAX_DEATHS = 3
const CLOSED = 1001
/** macOS의 sockaddr_un 한도(104바이트, 끝의 NUL 포함). */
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
 * 화면 앱을 띄우고 끝낸다. 둘 다 스스로 시간을 제한해 반드시 끝나야 한다.
 * stop은 앱이 남아 있지 않을 때까지 기다리고, 떠 있지 않아도 성공한다.
 */
export type ScreenLauncher = { start(): Promise<void>; stop(): Promise<void> }
export type Viewer = { send(data: Uint8Array | ScreenStatus): void; close(code: number): void }
export type ScreenPermission = { screen: boolean; input: boolean }

export type ScreenHubOptions = {
  dir: string
  launcher: ScreenLauncher
  /** 상태 변화와 오류 코드만 남긴다. 토큰, 입력, 프레임은 넘기지 않는다. */
  log(line: string): void
  /** 앱이 권한을 알릴 때마다 부른다. */
  onPermission?(p: ScreenPermission): void
  /** 마지막 화면이 닫히고 앱을 끝낼 때까지. */
  idleMs?: number
  /** 앱이 죽고 다시 띄울 때까지. */
  restartMs?: number
  /** 띄운 앱이 hello를 보낼 때까지. */
  connectMs?: number
  /** 접속한 쪽이 토큰을 보낼 때까지. */
  authMs?: number
  /** `keyframe` 요청 사이의 최소 간격. */
  keyframeMs?: number
  /** 이 안에 세 번 죽으면 멈춘다. */
  deathWindowMs?: number
  /** 확인이 왕복 시간보다 이만큼 넘게 늦으면 밀린 것으로 본다. 느린 망에서는 장수보다 먼저 걸린다. */
  holdMs?: number
  /**
   * 쉬는 동안 거의 따라잡은 화면에서 확인이 이만큼(느린 망에서는 한 장을 보내는 시간의 두 배) 끊기면 더 기다리지 않는다.
   * 디코더가 몇 장을 붙들고 있으면 다음 프레임이 갈 때까지 확인이 오지 않는다.
   */
  drainMs?: number
  /** 왕복 시간을 기억하는 시간. 보는 중에 왕복이 늘어나면 이 시간의 두 배 안에 따라간다. */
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

/** 앱을 한 번 띄운 것. 끝나면 버리고 새로 만든다. */
type Run = {
  /** 인증에 한 번 쓰면 비운다. */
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
  /** 마지막으로 알린 상태. 같은 것을 거듭 보내지 않는다. */
  status?: string
  /** 마지막으로 보낸 설정(kind 2). */
  config?: Buffer
  /** 연결 내내 쌓이는 kind 3·4의 수. 앱이 다시 떠도 이어서 센다. */
  sent: number
  acked: number
  /** 확인받지 못한 프레임과 그 늦은 정도. */
  lag: Lag
  paused: boolean
  waitingKey: boolean
}

type Ask = { ok(p: ScreenPermission): void; fail(e: Error): void }

/** 화면 앱이 거꾸로 접속해 오는 주소. */
export function screenEndpoint(dir: string): string {
  const full = resolve(dir)
  if (process.platform === 'win32')
    return `\\\\.\\pipe\\krill-screen-${createHash('sha256').update(full).digest('hex').slice(0, 12)}`
  const path = join(full, 'screen.sock')
  const bytes = Buffer.byteLength(path)
  if (bytes > MAX_SOCKET_PATH) throw new Error(`화면 소켓 경로가 너무 길다(${bytes}바이트, 최대 ${MAX_SOCKET_PATH})`)
  return path
}

/** 화면 앱 하나의 수명을 맡고, 앱이 보낸 프레임을 여러 화면에 나눈다. */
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
  /** launcher의 start와 stop은 겹치지 않게 차례로 부른다. */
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
    server.on('error', (e) => this.o.log(`화면 소켓 오류: ${errorCode(e)}`))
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
    // macOS의 권한 확인은 떠 있는 앱 안에서 옛 값일 수 있다. 보던 사람을 끊지 않는 선에서 새로 띄워 확인한다.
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

  /** 지금 권한을 새로 확인하고, 빠진 것이 있으면 macOS에 요청하게 한다. 사용자의 답은 기다리지 않는다. */
  askPermission(): Promise<ScreenPermission> {
    if (this.closed) return Promise.reject(new Error('화면 앱을 쓸 수 없다: 데몬이 닫혔다'))
    const hello = this.run?.hello
    if (hello?.screen && hello.input) return Promise.resolve({ screen: true, input: true })
    return new Promise((ok, fail) => {
      this.asks.push({ ok, fail })
      this.ensureRun(hello !== undefined)
      this.showStatus()
    })
  }

  /** 모든 화면을 닫고 앱을 끝낸다. 부른 순간부터 입력은 앱에 닿지 않는다. 나중에 다시 `add`할 수 있다. */
  async stop(code: number): Promise<void> {
    const gone = [...this.watching]
    this.watching.clear()
    clearTimeout(this.idleTimer)
    clearTimeout(this.restartTimer)
    this.restartTimer = undefined
    this.forgetDeaths()
    this.endRun()
    this.failAsks('화면 앱을 멈췄다')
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

  // ── 앱의 수명 ──

  private get wanted(): boolean {
    return this.watching.size > 0 || this.asks.length > 0
  }

  /** 앱이 돌거나 곧 뜨게 한다. fresh면 떠 있는 앱을 버리고 새로 띄운다(죽은 것으로 세지 않는다). */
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
      arm() // 앞선 앱이 끝나기를 기다린 시간은 빼고 잰다
      try {
        removeFile(this.tokenPath)
        writeFileSync(this.tokenPath, run.token!, { mode: 0o600, flag: 'wx' })
        this.o.log('화면 앱을 띄운다')
        await this.o.launcher.start()
      } catch (e) {
        this.died(run, errorCode(e))
      }
    })
  }

  /** 앱을 버린다. 소켓이 닫히면 앱이 스스로 끝나고, 남으면 launcher가 끝낸다. */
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
        this.o.log(`화면 앱을 끝내지 못했다: ${errorCode(e)}`)
      }
    })
  }

  private died(run: Run, code: string): void {
    if (this.run !== run) return
    this.o.log(`화면 앱이 끊겼다: ${code}`)
    this.endRun()
    const now = performance.now()
    this.deaths = [...this.deaths.filter((at) => now - at < this.o.deathWindowMs), now]
    if (!this.wanted) return
    if (this.deaths.length >= MAX_DEATHS) {
      this.failed = true
      this.o.log('화면 앱이 거듭 끊겨 멈춘다: helper_failed')
      this.failAsks('화면 앱이 거듭 끊겼다')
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
      if (this.run) this.o.log('보는 화면이 없어 화면 앱을 끝낸다')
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
      this.o.log(`화면 토큰 파일을 지우지 못했다: ${errorCode(e)}`)
    }
  }

  // ── 앱 소켓 ──

  private accept(socket: Socket): void {
    this.sockets.add(socket)
    const reader = new WireReader()
    const authTimer = setTimeout(() => socket.destroy(), this.o.authMs)
    /** 인증한 뒤에만 있다. */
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
        // 오류 글에는 받은 내용이 섞일 수 있어 남기지 않는다.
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
    if (first) this.o.log(`화면 앱이 붙었다: 화면 기록 ${hello.screen}, 입력 ${hello.input}`)
    try {
      this.o.onPermission?.(permission)
    } catch (e) {
      this.o.log(`권한 상태를 저장하지 못했다: ${errorCode(e)}`)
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

  /** 앱은 `start` 뒤 첫 프레임을 설정과 키프레임으로 보낸다. */
  private startCapture(run: Run): void {
    if (run.started) return
    run.started = true
    this.tell(run, { type: 'start' })
  }

  // ── 화면들 ──

  private status(): ScreenStatus {
    if (this.failed) return { type: 'status', state: 'error', code: 'helper_failed' }
    const hello = this.run?.hello
    if (!hello) return { type: 'status', state: 'starting' }
    if (!hello.screen) return { type: 'status', state: 'error', code: 'no_screen_permission' }
    // 꺼진 모니터는 크기를 모른다. 앱이 깨운 뒤 hello를 다시 보낸다.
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
      if (run?.drainTimer && pending(w) <= RESUME_AT) this.stopDraining(run) // 아직 비우는 중이다. 아래에서 다시 잰다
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
    if (kind === 1) throw new Error('화면 앱은 H.264만 보낸다')
    if (!run.started) return
    if (kind === 2) {
      run.config = Buffer.from(body) // 받은 조각을 통째로 붙들지 않게 복사한다
      for (const w of this.watching) if (!w.paused) this.sendConfig(run, w)
      return
    }
    if (!run.config) throw new Error('설정보다 프레임이 먼저 왔다')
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
    // 가장 빠른 화면까지 밀렸을 때만 쉰다.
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

  /** 가까운 요청은 하나로 합친다. 미룬 요청은 그때도 기다리는 화면이 있을 때만 보낸다. */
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

/** 길이와 내용을 시간 차이로 알 수 없게 해시끼리 비교한다. */
function sameSecret(a: string, b: string): boolean {
  const hash = (s: string) => createHash('sha256').update(s).digest()
  return timingSafeEqual(hash(a), hash(b))
}

/** 오류 글에는 경로나 사용자 이름이 들어갈 수 있어 코드만 쓴다. */
export const errorCode = (e: unknown): string => String((e as NodeJS.ErrnoException | undefined)?.code ?? 'unknown')

function removeFile(path: string): void {
  try {
    unlinkSync(path)
  } catch (e) {
    if (errorCode(e) !== 'ENOENT') throw e
  }
}

/** 비정상으로 끝난 데몬이 남긴 소켓을 치운다. 소켓이 아닌 파일은 건드리지 않는다. */
function removeSocket(path: string): void {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSocket()) unlinkSync(path)
}
