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

/** 마지막 화면이 떠나고 세션을 닫기까지(ms). */
export const IDLE_CLOSE_MS = 60_000
/** 끊긴 뒤 다시 붙기를 시도하는 한도(ms). */
export const RECONNECT_LIMIT_MS = 30_000
const RECONNECT_FIRST_MS = 500
const RECONNECT_MAX_STEP_MS = 5_000

/**
 * 기기 칸(iOS 시뮬레이터·Android 에뮬레이터)의 목록·화면 세션·입력.
 * 기기마다 세션 하나를 화면들이 나눠 쓰고, 호스트마다 orca 터널 하나를 세션들이 나눠 쓴다.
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

  // ── 세션 ──

  /** 기기 화면 세션을 연다(이미 있으면 그 세션). 시작은 뒤에서 이어지고 상태는 화면에 알린다. */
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
    // 화면이 붙지 않으면 이 세션도 유휴로 닫힌다.
    this.armIdle(s)
    void this.begin(s)
    return s.id
  }

  /** 화면을 붙인다. 현재 상태와 바로 그릴 수 있는 프레임을 곧장 보낸다. 돌려준 함수로 뗀다. */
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
      // 키프레임은 정지 화면에서 몇 초(iOS는 1분까지) 간격이라, 새 화면에 마지막 config·키·delta를 바로 준다.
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
      // 끄는 중에 탭을 닫으면 기기에는 손가락이 눌린 채 남는다.
      if (s.touching) void this.input(s.id, { ...s.touching, phase: 'end' }).catch(() => undefined)
      this.armIdle(s)
    }
  }

  /** 화면이 다시 그릴 조각이나 JPEG를 달라고 한다. */
  want(sessionId: string, viewer: DeviceViewer, what: 'key' | 'jpeg'): void {
    const s = this.sessions.get(sessionId)
    const q = s && [...s.viewers].find((x) => x.v === viewer)
    if (s && q) want(s, q, what)
  }

  /** 세션의 지금 상태(없으면 undefined). */
  status(sessionId: string): DeviceStatus | undefined {
    const s = this.sessions.get(sessionId)
    return s && !s.closed ? s.state : undefined
  }

  async input(sessionId: string, m: DeviceInput): Promise<void> {
    const s = this.sessions.get(sessionId)
    if (!s || s.closed) throw new DeviceSessionNotFound()
    // 붙는 중·끊긴 동안의 입력은 버린다(다시 붙은 뒤 엉뚱한 곳을 누르지 않게).
    if (s.state.state !== 'live') return
    if (m.type === 'touch') s.touching = m.phase === 'end' ? undefined : m
    if (s.ios) {
      // 받은 차례대로 보낸다(실측: "7","8",지우기가 "78"이 됐다).
      const ios = s.ios
      if (m.type === 'touch' && m.phase === 'begin') void checkBlocked(s, ios.udid, this.opts)
      const typed = m.type === 'text' && !m.paste ? m : undefined
      // 글자마다 orca를 부르면 한글이 몇 초씩 밀린다. 앞 글을 보내는 동안 친 글은 모은다.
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
   * 기기 자체를 끈다. 둘 다 orca emulator.shutdown(Android는 그 기기에서 `adb emu kill`)을 쓴다.
   * Android는 orca가 거절하면(그 orca가 SDK를 못 찾음 등) 터널 adb `reboot -p`로 끈다. emulator.kill은 부르지 않는다.
   */
  async shutdown(hostId: string, deviceId: string): Promise<void> {
    const { platform, orcaId } = parseDeviceId(deviceId)
    const conn = this.opts.connection(hostId)
    const cur = this.byDevice.get(`${hostId}\u0000${deviceId}`)
    if (platform === 'ios') await this.deps.emulator.shutdown(conn, orcaId)
    else
      try {
        // 실측: `reboot -p`로 끄면 quickboot가 꺼지는 중인 화면을 저장해 다음 부팅이 adb offline에 멈췄다.
        await this.deps.emulator.shutdown(conn, orcaId)
      } catch (e) {
        if (!(e instanceof OrcaRpcError)) throw e
        this.opts.log(`Android 끄기: orca 거절(${errorKind(e)}), 터널 adb로 끔`)
        await this.tunnels.withAdb(hostId, async (adb) => {
          const serial = await findSerial(adb, orcaId).catch((err: unknown) => {
            throw adbError(err)
          })
          // 못 찾았는데 끈 척하면(204) 화면은 기기가 꺼졌다고 믿는다.
          if (!serial) throw new DeviceNotRunning()
          // orca의 거절에는 실제 휴대폰이라는 까닭도 있다. 휴대폰을 끄면 여기서 다시 켤 수 없다.
          if (!(await isEmulator(adb, serial))) throw new DeviceError('physical_device')
          await adb.shell(serial, 'reboot -p')
        })
      }
    if (cur && !cur.closed) {
      this.closeSession(cur)
    }
  }

  /** 서버 종료: 모든 세션과 터널을 닫는다. */
  closeAll(): void {
    for (const s of this.sessions.values()) this.closeSession(s)
    this.tunnels.closeAll()
  }

  // ── 상태·타이머 ──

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

  /** 지금 연결 자원을 모두 닫고 대기열·캐시를 비운다. 뒤에 오는 콜백은 세대로 버린다. */
  private teardown(s: Session): void {
    s.gen++
    for (const c of s.closers.splice(0).reverse()) {
      try {
        c()
      } catch {
        // 이미 닫힘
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

  /** 스트림이 끝났다. 터널이 죽어서면 다시 붙고, 아니면(기기를 껐다 등) disconnected. */
  private lost(s: Session, gen: number): void {
    if (s.closed || gen !== s.gen) return
    const viaTunnel = s.tunnel?.closed === true
    this.teardown(s)
    if (viaTunnel) this.reconnect(s)
    else {
      this.opts.log(`기기 화면 끝남: ${s.platform}`)
      setState(s, { state: 'disconnected' })
    }
  }

  private reconnect(s: Session): void {
    this.opts.log(`기기 화면 다시 연결: ${s.platform}`)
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

  // ── 시작 ──

  private async begin(s: Session): Promise<void> {
    try {
      await this.start(s)
    } catch (e) {
      if (e instanceof Stale || s.closed) return
      this.teardown(s)
      const code = e instanceof DeviceError ? e.code : 'open_failed'
      this.opts.log(`기기 화면 열기 실패: ${s.platform} ${code} (${errorKind(e)})`)
      setState(s, { state: 'error', code, message: clientMessage(code) })
    }
  }

  /** 터널을 잡고 기기 화면을 연다. 성공하면 live. 도중에 만든 자원은 s.closers에 둔다. */
  private async start(s: Session): Promise<void> {
    const gen = s.gen
    /** await 뒤에 부른다. 그 사이 정리됐으면 방금 만든 것을 닫고 그만둔다. */
    const keep = <T>(thing: T, close: (t: T) => void): T => {
      if (s.closed || s.gen !== gen) {
        try {
          close(thing)
        } catch {
          // 이미 닫힘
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
      // 시작 도중 정리됐으면(터널 끊김 → 다시 연결이 이미 돌고 있다) 이 실패는 버린다.
      if (e instanceof Stale || s.closed || s.gen !== gen) throw new Stale()
      // 터널이 죽었는데 아직 lost가 돌지 않았으면 여기서 다시 연결로 넘긴다.
      if (tunnel.closed) {
        this.lost(s, gen)
        throw new Stale()
      }
      throw e
    }
    // 시작하는 사이 터널이 죽었으면 바로 다시 붙는다.
    if (tunnel.closed) {
      this.lost(s, gen)
      throw new Stale()
    }
  }
}
