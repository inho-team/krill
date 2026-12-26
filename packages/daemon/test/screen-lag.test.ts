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
 * Connects the real hub to a slow network and measures frame counts and delay. The clock is fake so the result is the same even on a busy computer,
 * and the socket to the app delivers instantly on call without real I/O. The fake clock applies to the whole file, so do not mix in other tests.
 */
const net = vi.hoisted((): { accept: (socket: unknown) => void } => ({ accept: () => undefined }))
vi.mock('node:net', () => ({
  createServer: (accept: (socket: unknown) => void) => {
    net.accept = accept
    const server = {
      once: () => server,
      on: () => server,
      listen: (path: string, done: () => void) => {
        if (!win) writeFileSync(path, '') // hub changes the permissions of the socket file
        done()
      },
      close: (done: () => void) => done(),
    }
    return server
  },
}))

/** The screen app connected to hub. Remembers the last hold it received. */
class App extends EventEmitter {
  destroyed = false
  started = false
  held = false
  private readonly reader = new WireReader()

  /** What hub sent to the app */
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
  /** Size of the nth frame (KB) */
  kb: (n: number) => number
  /** Number of frames the decoder holds */
  keeps?: number
  /** Average delay added in each direction. The order does not change. */
  jitterMs?: number
}
const RUN_MS = 60_000

/** Simulates a 60 fps app for 1 minute. fps is the number of frames painted per second in that time, and p95 is the time from sending to painting. */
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

describe('frame rate and delay by network', { concurrent: false }, () => {
  test('pauses do not continue on a slow network even if the decoder holds a few frames', async () => {
    const line = { mbps: 2, rttMs: () => 20, kb: () => 10 }
    const plain = await stream(line)
    for (const keeps of [1, 2, 3]) {
      const { fps, p95 } = await stream({ ...line, keeps })
      expect(fps()).toBeGreaterThan(plain.fps() * 0.75)
      expect(p95).toBeLessThan(1000)
    }
  })

  test('recovers the frame rate within 5 seconds even if the round trip grows while viewing', async () => {
    const rttMs = (at: number) => (at < 20_000 ? 20 : 200)
    const { fps } = await stream({ mbps: 100, rttMs, kb: () => 10 })
    expect(fps(26_000)).toBeGreaterThan(fps(0, 20_000) * 0.8)
  })

  test('on a network that is not behind, does not pause even if frame sizes and ack intervals vary', async () => {
    // Mixes in an occasional large one, like the keyframe that used to come every 10 seconds.
    const kb = (n: number) => (n % 200 === 100 ? 100 : 1 + ((n * 37) % 50))
    for (const rtt of [100, 150, 200]) {
      const { fps } = await stream({ mbps: 50, rttMs: () => rtt, kb, jitterMs: 5 })
      expect(fps()).toBeGreaterThan(55)
    }
  })

  test('at 2 Mbps the delay stays within 1 second even with large frames', async () => {
    const { p95 } = await stream({ mbps: 2, rttMs: () => 5, kb: () => 23 })
    expect(p95).toBeLessThan(1000)
  })
})
