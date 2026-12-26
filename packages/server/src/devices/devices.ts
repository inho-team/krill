import { randomUUID } from 'node:crypto'
import { OrcaRpcError } from '@pitter/orca-client'
import type { DeviceInput, DeviceListResponse, DeviceStatus } from '@pitter/protocol'
import { androidInput, findSerial, isEmulator, startAndroid } from './device-android.js'
import {
  adbError,
  clientMessage,
  DeviceError,
  DeviceNotRunning,
  DeviceSessionNotFound,
  errorKind,
  parseDeviceId,
} from './device-errors.js'
import { flush } from './device-frames.js'
import { checkBlocked, iosInput, startIos } from './device-ios.js'
import { listDevices } from './device-list.js'
import {
  setState,
  Stale,
  type DeviceServiceOptions,
  type DeviceStart,
  type DeviceViewer,
  type Session,
  type ViewerQueue,
} from './device-session.js'
import { DeviceTunnels } from './device-tunnels.js'
import { refresh, syncVideo, want } from './device-video.js'

/** From the last screen leaving to closing the session (ms). */
export const IDLE_CLOSE_MS = 60_000
/** How long to keep trying to reattach after a disconnect (ms). */
export const RECONNECT_LIMIT_MS = 30_000
const RECONNECT_FIRST_MS = 500
const RECONNECT_MAX_STEP_MS = 5_000

/**
 * List, screen sessions and input for the device pane (iOS simulators and Android emulators).
 * Screens share one session per device, and sessions share one orca tunnel per host.
 */
export class DeviceService {
  private readonly sessions = new Map<string, Session>()
  private readonly byDevice = new Map<string, Session>()
  private readonly tunnels: DeviceTunnels

  constructor(private readonly opts: DeviceServiceOptions) {
    this.tunnels = new DeviceTunnels({
      deps: opts.deps,
      connection: opts.connection,
      onLost: (tunnel) => {
        for (const s of this.sessions.values()) if (s.tunnel === tunnel && !s.closed) this.lost(s, s.gen)
      },
    })
  }

  private get deps() {
    return this.opts.deps
  }

  async list(hostId: string): Promise<DeviceListResponse> {
    return await listDevices(hostId, this.opts.connection(hostId), this.deps, this.tunnels)
  }

  // ── Sessions ──

  /** Opens a device screen session (or returns the existing one). The start continues in the background, and the state is reported to the screens. */
  async open(hostId: string, deviceId: string, phone: boolean): Promise<string> {
    const { platform, orcaId } = parseDeviceId(deviceId)
    this.opts.connection(hostId)
    const key = `${hostId}\u0000${deviceId}`
    const cur = this.byDevice.get(key)
    if (cur && !cur.closed) {
      if (cur.state.state !== 'disconnected' && cur.state.state !== 'error') return cur.id
      this.closeSession(cur)
    }
    const s: Session = {
      id: randomUUID(),
      hostId,
      deviceId,
      platform,
      orcaId,
      phone,
      state: { type: 'status', state: 'starting' },
      viewers: new Set(),
      gen: 0,
      closers: [],
      tunnel: undefined,
      ios: undefined,
      video: undefined,
      android: undefined,
      rotation: 0,
      closed: false,
      idleTimer: undefined,
      retryTimer: undefined,
      limitTimer: undefined,
      lastJpeg: undefined,
      lastFrameAt: 0,
      config: undefined,
      gop: [],
      gopBroken: false,
      size: undefined,
      inputWarned: undefined,
      inputChain: Promise.resolve(),
      typing: undefined,
      orientation: undefined,
      physical: false,
      blocked: false,
      blockedAt: 0,
      touching: undefined,
    }
    this.sessions.set(s.id, s)
    this.byDevice.set(key, s)
    // If no screen attaches, this session closes as idle too.
    this.armIdle(s)
    void this.begin(s)
    return s.id
  }

  /** Attaches a screen. Sends the current state and frames it can draw right away. Detach with the returned function. */
  attachViewer(sessionId: string, viewer: DeviceViewer): () => void {
    const s = this.sessions.get(sessionId)
    if (!s || s.closed) throw new DeviceSessionNotFound()
    const jpeg = s.platform === 'ios' && !viewer.h264
    const q: ViewerQueue = { v: viewer, queue: [], dropping: false, jpeg, asks: [], timer: undefined }
    s.viewers.add(q)
    clearTimeout(s.idleTimer)
    s.idleTimer = undefined
    viewer.status(s.state)
    if (s.platform === 'ios' && (jpeg || !s.video?.h264Path)) {
      if (s.lastJpeg) q.queue.push(s.lastJpeg)
    } else {
      // On a still screen, keyframes are seconds apart (up to a minute on iOS), so give a new screen the last config, keyframe and deltas right away.
      if (s.config) q.queue.push(s.config)
      q.queue.push(...s.gop)
      q.dropping = s.gopBroken
      if (s.gopBroken) refresh(s)
    }
    flush(q)
    syncVideo(s)
    return () => {
      if (!s.viewers.delete(q)) return
      clearTimeout(q.timer)
      if (s.closed) return
      if (s.viewers.size > 0) return syncVideo(s)
      // If the tab closes mid-drag, the finger would stay pressed on the device.
      if (s.touching) void this.input(s.id, { ...s.touching, phase: 'end' }).catch(() => undefined)
      this.armIdle(s)
    }
  }

  /** The screen asks for pieces to draw again, or for JPEG. */
  want(sessionId: string, viewer: DeviceViewer, what: 'key' | 'jpeg'): void {
    const s = this.sessions.get(sessionId)
    const q = s && [...s.viewers].find((x) => x.v === viewer)
    if (s && q) want(s, q, what)
  }

  /** The session's current state (undefined if none). */
  status(sessionId: string): DeviceStatus | undefined {
    const s = this.sessions.get(sessionId)
    return s && !s.closed ? s.state : undefined
  }

  async input(sessionId: string, m: DeviceInput): Promise<void> {
    const s = this.sessions.get(sessionId)
    if (!s || s.closed) throw new DeviceSessionNotFound()
    // Input while attaching or disconnected is dropped (so it does not press the wrong place after reattaching).
    if (s.state.state !== 'live') return
    if (m.type === 'touch') s.touching = m.phase === 'end' ? undefined : m
    if (s.ios) {
      // Send in the order received (measured: "7", "8", backspace became "78").
      const ios = s.ios
      if (m.type === 'touch' && m.phase === 'begin') void checkBlocked(s, ios.udid, this.opts)
      const typed = m.type === 'text' && !m.paste ? m : undefined
      // Calling orca per character delays Korean by seconds. Gather text typed while the previous text is being sent.
      if (typed && s.typing) {
        s.typing.text += typed.text
        return await s.typing.done
      }
      const item = typed ? { text: typed.text, done: Promise.resolve() } : undefined
      s.typing = item
      const run = s.inputChain.then(() => {
        if (!item) return iosInput(s, ios, m, this.opts)
        if (s.typing === item) s.typing = undefined
        return iosInput(s, ios, { type: 'text', text: item.text }, this.opts)
      })
      if (item) item.done = run
      s.inputChain = run.catch(() => undefined)
      return await run
    }
    if (s.android) return await androidInput(s, s.android, m)
  }

  /**
   * Turns off the device itself. Both use orca emulator.shutdown (for Android, `adb emu kill` on that device).
   * For Android, if orca refuses (for example that orca cannot find the SDK), turns it off with adb `reboot -p` over the tunnel. emulator.kill is not called.
   */
  async shutdown(hostId: string, deviceId: string): Promise<void> {
    const { platform, orcaId } = parseDeviceId(deviceId)
    const conn = this.opts.connection(hostId)
    const cur = this.byDevice.get(`${hostId}\u0000${deviceId}`)
    if (platform === 'ios') await this.deps.emulator.shutdown(conn, orcaId)
    else
      try {
        // Measured: with `reboot -p`, quickboot saved the screen while shutting down and the next boot stuck at adb offline.
        await this.deps.emulator.shutdown(conn, orcaId)
      } catch (e) {
        if (!(e instanceof OrcaRpcError)) throw e
        this.opts.log(`Android off: orca refused (${errorKind(e)}), turned off with adb over the tunnel`)
        await this.tunnels.withAdb(hostId, async (adb) => {
          const serial = await findSerial(adb, orcaId).catch((err: unknown) => {
            throw adbError(err)
          })
          // Pretending it was turned off (204) when it was not found would make the screen believe the device is off.
          if (!serial) throw new DeviceNotRunning()
          // One reason orca refuses is that it is a real phone. A phone turned off cannot be turned on again from here.
          if (!(await isEmulator(adb, serial))) throw new DeviceError('physical_device')
          await adb.shell(serial, 'reboot -p')
        })
      }
    if (cur && !cur.closed) {
      this.closeSession(cur)
    }
  }

  /** Server shutdown: closes all sessions and tunnels. */
  closeAll(): void {
    for (const s of this.sessions.values()) this.closeSession(s)
    this.tunnels.closeAll()
  }

  // ── State and timers ──

  private armIdle(s: Session): void {
    clearTimeout(s.idleTimer)
    s.idleTimer = setTimeout(() => this.closeSession(s), IDLE_CLOSE_MS)
    s.idleTimer.unref?.()
  }

  private closeSession(s: Session): void {
    if (s.closed) return
    s.closed = true
    clearTimeout(s.idleTimer)
    clearTimeout(s.retryTimer)
    clearTimeout(s.limitTimer)
    this.teardown(s)
    this.sessions.delete(s.id)
    const key = `${s.hostId}\u0000${s.deviceId}`
    if (this.byDevice.get(key) === s) this.byDevice.delete(key)
    if (s.state.state !== 'disconnected' && s.state.state !== 'error') setState(s, { state: 'disconnected' })
    for (const q of s.viewers) clearTimeout(q.timer)
  }

  /** Closes all current connection resources and empties queues and caches. Later callbacks are dropped by generation. */
  private teardown(s: Session): void {
    s.gen++
    for (const c of s.closers.splice(0).reverse()) {
      try {
        c()
      } catch {
        // Already closed
      }
    }
    s.ios = undefined
    s.video = undefined
    s.blocked = false
    s.blockedAt = 0
    s.android = undefined
    s.touching = undefined
    s.tunnel = undefined
    s.lastJpeg = undefined
    s.config = undefined
    s.gop = []
    s.gopBroken = false
    s.size = undefined
    for (const q of s.viewers) {
      q.queue = []
      q.dropping = false
    }
    this.tunnels.release(s.hostId, s)
  }

  /** The stream ended. Reattaches if the tunnel died; otherwise (such as the device being turned off) disconnected. */
  private lost(s: Session, gen: number): void {
    if (s.closed || gen !== s.gen) return
    const viaTunnel = s.tunnel?.closed === true
    this.teardown(s)
    if (viaTunnel) this.reconnect(s)
    else {
      this.opts.log(`device screen ended: ${s.platform}`)
      setState(s, { state: 'disconnected' })
    }
  }

  private reconnect(s: Session): void {
    this.opts.log(`device screen reconnecting: ${s.platform}`)
    setState(s, { state: 'reconnecting' })
    clearTimeout(s.limitTimer)
    clearTimeout(s.retryTimer)
    const deadline = Date.now() + RECONNECT_LIMIT_MS
    s.limitTimer = setTimeout(() => {
      s.limitTimer = undefined
      if (s.closed || s.state.state !== 'reconnecting') return
      clearTimeout(s.retryTimer)
      this.teardown(s)
      setState(s, { state: 'disconnected' })
    }, RECONNECT_LIMIT_MS)
    s.limitTimer.unref?.()
    let step = 0
    const attempt = async () => {
      s.retryTimer = undefined
      if (s.closed || s.state.state !== 'reconnecting') return
      try {
        await this.start(s)
        clearTimeout(s.limitTimer)
        s.limitTimer = undefined
      } catch (e) {
        if (e instanceof Stale || s.closed || s.state.state !== 'reconnecting') return
        this.teardown(s)
        const delay = Math.min(1000 * 2 ** step++, RECONNECT_MAX_STEP_MS)
        if (Date.now() + delay >= deadline) return
        clearTimeout(s.retryTimer)
        s.retryTimer = setTimeout(() => void attempt(), delay)
        s.retryTimer.unref?.()
      }
    }
    clearTimeout(s.retryTimer)
    s.retryTimer = setTimeout(() => void attempt(), RECONNECT_FIRST_MS)
    s.retryTimer.unref?.()
  }

  // ── Start ──

  private async begin(s: Session): Promise<void> {
    try {
      await this.start(s)
    } catch (e) {
      if (e instanceof Stale || s.closed) return
      this.teardown(s)
      const code = e instanceof DeviceError ? e.code : 'open_failed'
      this.opts.log(`could not open device screen: ${s.platform} ${code} (${errorKind(e)})`)
      setState(s, { state: 'error', code, message: clientMessage(code) })
    }
  }

  /** Takes the tunnel and opens the device screen. On success, live. Resources created along the way go in s.closers. */
  private async start(s: Session): Promise<void> {
    const gen = s.gen
    /** Called after an await. If cleaned up meanwhile, closes what was just created and gives up. */
    const keep = <T>(thing: T, close: (t: T) => void): T => {
      if (s.closed || s.gen !== gen) {
        try {
          close(thing)
        } catch {
          // Already closed
        }
        throw new Stale()
      }
      s.closers.push(() => close(thing))
      return thing
    }
    const conn = this.opts.connection(s.hostId)
    const tunnel = await this.tunnels.acquire(s.hostId, s)
    if (s.closed || s.gen !== gen) throw new Stale()
    s.tunnel = tunnel
    try {
      const start: DeviceStart = {
        s,
        gen,
        conn,
        tunnel,
        keep,
        opts: this.opts,
        lost: () => this.lost(s, gen),
        stop: () => {
          this.teardown(s)
          setState(s, { state: 'disconnected' })
        },
      }
      if (s.platform === 'ios') await startIos(start)
      else await startAndroid(start)
    } catch (e) {
      // If it was cleaned up during the start (tunnel dropped → reconnecting is already running), drop this failure.
      if (e instanceof Stale || s.closed || s.gen !== gen) throw new Stale()
      // If the tunnel died but lost has not run yet, hand over to reconnecting here.
      if (tunnel.closed) {
        this.lost(s, gen)
        throw new Stale()
      }
      throw e
    }
    // If the tunnel died while starting, reattach right away.
    if (tunnel.closed) {
      this.lost(s, gen)
      throw new Stale()
    }
  }
}
