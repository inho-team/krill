import { EventEmitter } from 'node:events'
import { writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { decodeDeviceFrame, encodeDeviceFrame } from '@pitter/protocol'
import { describe, expect, test, vi } from 'vitest'
import { ScreenHub } from '../src/screen-module/hub.js'
import { encodeWire, WireReader } from '../src/screen-module/wire.js'
import { readToken } from './fake-helper.js'
import { testDir, win } from './helpers.js'

/**
 * 실제 hub를 느린 망에 이어 장수와 지연을 잰다. 컴퓨터가 바빠도 결과가 같도록 시계는 가짜이고,
 * 앱과의 소켓도 실제 입출력 없이 부르는 즉시 전한다. 가짜 시계는 파일 전체에 걸리므로 다른 시험과 섞지 않는다.
 */
const net = vi.hoisted((): { accept: (socket: unknown) => void } => ({ accept: () => undefined }))
vi.mock('node:net', () => ({
  createServer: (accept: (socket: unknown) => void) => {
    net.accept = accept
    const server = {
      once: () => server,
      on: () => server,
      listen: (path: string, done: () => void) => {
        if (!win) writeFileSync(path, '') // hub가 소켓 파일의 권한을 바꾼다
        done()
      },
      close: (done: () => void) => done(),
    }
    return server
  },
}))

/** hub에 붙은 화면 앱. 마지막으로 받은 hold를 기억한다. */
class App extends EventEmitter {
  destroyed = false
  started = false
  held = false
  private readonly reader = new WireReader()

  /** hub가 앱에 보낸 것 */
  write(data: Buffer): void {
    for (const { body } of this.reader.push(data)) {
      const message = JSON.parse(body.toString('utf8')) as { type: string; on?: boolean }
      if (message.type === 'start') this.started = true
      if (message.type === 'hold') this.held = message.on!
    }
  }
  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('close')
  }
  json(value: object): void {
    this.emit('data', encodeWire(1, Buffer.from(JSON.stringify(value))))
  }
  frame(kind: 2 | 3 | 4, bytes: number): void {
    this.emit('data', encodeWire(2, encodeDeviceFrame(kind, 1920, 1080, 0, Buffer.alloc(bytes))))
  }
}

type Line = {
  mbps: number
  rttMs: (at: number) => number
  /** n번째 프레임의 크기(KB) */
  kb: (n: number) => number
  /** 디코더가 붙드는 장수 */
  keeps?: number
  /** 한쪽 방향마다 더해지는 평균 지연. 순서는 바뀌지 않는다. */
  jitterMs?: number
}
const RUN_MS = 60_000

/** 60fps 앱을 1분 동안 흉내 낸다. fps는 그 사이에 그린 장수, p95는 보내고 그릴 때까지의 시간이다. */
async function stream({ mbps, rttMs, kb, keeps = 0, jitterMs = 0 }: Line) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const dir = testDir()
  const app = new App()
  const launcher = {
    start: async () => {
      net.accept(app)
      app.json({ type: 'auth', token: readToken(dir) })
      app.json({ type: 'hello', v: 1, screen: true, input: true, width: 1920, height: 1080 })
    },
    stop: async () => undefined,
  }
  const hub = new ScreenHub({ dir, launcher, log: () => undefined })
  try {
    await hub.listen()
    const start = performance.now()
    const now = () => performance.now() - start
    let seed = 1
    const jitter = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return -Math.log(1 - seed / 2 ** 32) * jitterMs
    }
    const sent: number[] = []
    const drawn: { at: number; ms: number }[] = []
    const [line, down, up] = [{ at: 0 }, { at: 0 }, { at: 0 }]
    let arrived = 0
    const after = (way: { at: number }, at: number, run: () => void) => {
      way.at = Math.max(way.at, at + jitter())
      setTimeout(run, way.at - now())
    }
    const viewer = hub.add({
      send: (data) => {
        if (!(data instanceof Uint8Array) || decodeDeviceFrame(new Uint8Array(data).buffer).kind === 2) return
        sent.push(now())
        line.at = Math.max(line.at, now()) + (data.length * 8) / (mbps * 1000)
        const half = rttMs(now()) / 2
        after(down, line.at + half, () => {
          const shown = ++arrived - keeps
          if (shown <= 0) return
          drawn.push({ at: now(), ms: now() - sent[shown - 1]! })
          after(up, now() + half, () => viewer.input({ type: 'ack', frames: shown }))
        })
      },
      close: () => undefined,
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(app.started).toBe(true)
    app.frame(2, 1)
    app.frame(3, 1)
    let n = 0
    for (let next = 0; next < RUN_MS; next += 1000 / 60) {
      vi.advanceTimersByTime(Math.max(0, next - now()))
      if (!app.held) app.frame(4, kb(n++) * 1024)
    }
    const delays = drawn.map(({ ms }) => ms).sort((a, b) => a - b)
    const fps = (from = 0, to = RUN_MS) => (drawn.filter(({ at }) => at >= from && at < to).length * 1000) / (to - from)
    return { fps, p95: delays[Math.floor(delays.length * 0.95)]! }
  } finally {
    await hub.close()
    vi.useRealTimers()
    await rm(dir, { recursive: true, force: true })
  }
}

describe('망에 따른 장수와 지연', { concurrent: false }, () => {
  test('디코더가 몇 장을 붙들고 있어도 느린 망에서 멈춤이 이어지지 않는다', async () => {
    const line = { mbps: 2, rttMs: () => 20, kb: () => 10 }
    const plain = await stream(line)
    for (const keeps of [1, 2, 3]) {
      const { fps, p95 } = await stream({ ...line, keeps })
      expect(fps()).toBeGreaterThan(plain.fps() * 0.75)
      expect(p95).toBeLessThan(1000)
    }
  })

  test('보는 중에 왕복이 늘어나도 5초 안에 장수를 되찾는다', async () => {
    const rttMs = (at: number) => (at < 20_000 ? 20 : 200)
    const { fps } = await stream({ mbps: 100, rttMs, kb: () => 10 })
    expect(fps(26_000)).toBeGreaterThan(fps(0, 20_000) * 0.8)
  })

  test('밀리지 않은 망에서는 프레임 크기와 확인 간격이 들쭉날쭉해도 쉬지 않는다', async () => {
    // 10초마다 오던 키프레임처럼 가끔 큰 것도 섞는다.
    const kb = (n: number) => (n % 200 === 100 ? 100 : 1 + ((n * 37) % 50))
    for (const rtt of [100, 150, 200]) {
      const { fps } = await stream({ mbps: 50, rttMs: () => rtt, kb, jitterMs: 5 })
      expect(fps()).toBeGreaterThan(55)
    }
  })

  test('2Mbps에서 프레임이 커도 지연이 1초를 넘지 않는다', async () => {
    const { p95 } = await stream({ mbps: 2, rttMs: () => 5, kb: () => 23 })
    expect(p95).toBeLessThan(1000)
  })
})
