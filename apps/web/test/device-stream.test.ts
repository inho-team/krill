import { encodeDeviceFrame, type DeviceStatus } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import type { DeviceHandlers } from '../src/api/client.js'
import { createDeviceStream, h264CodecString } from '../src/device/device-stream.js'

// SPS(High 4.0) + PPS, Annex-B.
const SPS = [0, 0, 0, 1, 0x67, 0x64, 0x00, 0x28, 0xac, 0xd9]
const PPS = [0, 0, 0, 1, 0x68, 0xeb, 0xe3, 0xcb]
const config = new Uint8Array([...SPS, ...PPS])

test('codec string comes from SPS profile, constraints and level', () => {
  expect(h264CodecString(config)).toBe('avc1.640028')
  expect(h264CodecString(new Uint8Array([0, 0, 1, 0x67, 0x42, 0xc0, 0x1f, 0x11]))).toBe('avc1.42c01f')
  expect(h264CodecString(new Uint8Array(PPS))).toBeUndefined()
})

function fakeDecoder() {
  const made: FakeDecoder[] = []
  class FakeDecoder {
    state = 'unconfigured'
    decodeQueueSize = 0
    configured: unknown[] = []
    chunks: { type: string; timestamp: number; data: Uint8Array }[] = []
    constructor(readonly init: { output(f: unknown): void; error(e: Error): void }) {
      made.push(this)
    }
    configure(c: unknown) {
      this.state = 'configured'
      this.configured.push(c)
    }
    decode(c: { type: string; timestamp: number; data: Uint8Array }) {
      this.chunks.push(c)
    }
    reset() {
      this.state = 'unconfigured'
    }
    close() {
      this.state = 'closed'
    }
  }
  class FakeChunk {
    type: string
    timestamp: number
    data: Uint8Array
    constructor(i: { type: string; timestamp: number; data: Uint8Array }) {
      this.type = i.type
      this.timestamp = i.timestamp
      this.data = new Uint8Array(i.data)
    }
  }
  return { made, VideoDecoder: FakeDecoder as never, EncodedVideoChunk: FakeChunk as never }
}

function connectFake() {
  let handlers!: DeviceHandlers
  const sent: unknown[] = []
  let closed = false
  const connect = (h: DeviceHandlers) => {
    handlers = h
    return { send: (i: unknown) => void sent.push(i), close: () => void (closed = true) }
  }
  return {
    connect,
    get handlers() {
      return handlers
    },
    sent,
    get closed() {
      return closed
    },
  }
}

const frame = (kind: 1 | 2 | 3 | 4, data: Uint8Array, pts = 0) =>
  encodeDeviceFrame(kind, 576, 1280, pts, data).buffer as ArrayBuffer

test('h264 config configures decoder and is prepended to the first key frame', () => {
  const dec = fakeDecoder()
  const c = connectFake()
  const draw = vi.fn()
  const stream = createDeviceStream({
    connect: c.connect,
    deps: { VideoDecoder: dec.VideoDecoder, EncodedVideoChunk: dec.EncodedVideoChunk },
    sink: { status: vi.fn(), notice: vi.fn(), draw, closed: vi.fn() },
  })
  // A delta before the config is dropped.
  c.handlers.frame(frame(4, new Uint8Array([0, 0, 0, 1, 0x41, 1])))
  c.handlers.frame(frame(2, config))
  const d = dec.made[0]!
  expect(d.configured).toEqual([{ codec: 'avc1.640028', optimizeForLatency: true }])
  // A delta before the keyframe is dropped too.
  c.handlers.frame(frame(4, new Uint8Array([0, 0, 0, 1, 0x41, 2]), 5))
  expect(d.chunks).toHaveLength(0)
  const key = new Uint8Array([0, 0, 0, 1, 0x65, 9])
  c.handlers.frame(frame(3, key, 10))
  c.handlers.frame(frame(4, new Uint8Array([0, 0, 0, 1, 0x41, 3]), 20))
  expect(d.chunks.map((x) => x.type)).toEqual(['key', 'delta'])
  expect([...d.chunks[0]!.data]).toEqual([...config, ...key])
  expect(d.chunks[1]!.timestamp).toBe(20_000)
  // Draws the image from the decoder and closes it.
  const vf = { displayWidth: 576, displayHeight: 1280, close: vi.fn() }
  d.init.output(vf)
  expect(draw).toHaveBeenCalledWith(vf, 576, 1280)
  expect(vf.close).toHaveBeenCalled()
  stream.close()
  expect(c.closed).toBe(true)
  expect(d.state).toBe('closed')
})

test('full decode queue drops frames until the next key frame', () => {
  const dec = fakeDecoder()
  const c = connectFake()
  createDeviceStream({
    connect: c.connect,
    deps: { VideoDecoder: dec.VideoDecoder, EncodedVideoChunk: dec.EncodedVideoChunk },
    sink: { status: vi.fn(), notice: vi.fn(), draw: vi.fn(), closed: vi.fn() },
  })
  c.handlers.frame(frame(2, config))
  const d = dec.made[0]!
  c.handlers.frame(frame(3, new Uint8Array([0, 0, 0, 1, 0x65, 1]), 0))
  c.handlers.frame(frame(4, new Uint8Array([0, 0, 0, 1, 0x41, 2]), 10))
  expect(d.chunks).toHaveLength(2)
  // When the decoder falls behind (8, same as orca AVCC_MAX_DECODE_QUEUE), drops instead of piling up.
  d.decodeQueueSize = 8
  c.handlers.frame(frame(4, new Uint8Array([0, 0, 0, 1, 0x41, 3]), 20))
  expect(d.chunks).toHaveLength(2)
  // Even once it clears, a delta after a dropped one cannot be drawn, so it waits for the next keyframe.
  d.decodeQueueSize = 0
  c.handlers.frame(frame(4, new Uint8Array([0, 0, 0, 1, 0x41, 4]), 30))
  expect(d.chunks).toHaveLength(2)
  c.handlers.frame(frame(3, new Uint8Array([0, 0, 0, 1, 0x65, 5]), 40))
  c.handlers.frame(frame(4, new Uint8Array([0, 0, 0, 1, 0x41, 6]), 50))
  expect(d.chunks.map((x) => [x.type, x.data.at(-1)])).toEqual([
    ['key', 1],
    ['delta', 2],
    ['key', 5],
    ['delta', 6],
  ])
})

test('status with input code is a notice, not a state change', () => {
  const c = connectFake()
  const status = vi.fn()
  const notice = vi.fn()
  createDeviceStream({ connect: c.connect, deps: {}, sink: { status, notice, draw: vi.fn(), closed: vi.fn() } })
  const live: DeviceStatus = { type: 'status', state: 'live', width: 1, height: 2 }
  c.handlers.status(live)
  c.handlers.status({ ...live, code: 'bad_input', message: 'wrong' })
  expect(status).toHaveBeenCalledTimes(1)
  expect(notice).toHaveBeenCalledWith('bad_input')
})

test('jpeg frames draw latest only while a decode is pending', async () => {
  const c = connectFake()
  const draw = vi.fn()
  let resolve!: (b: unknown) => void
  const createImageBitmap = vi.fn(() => new Promise((r) => (resolve = r)))
  createDeviceStream({
    connect: c.connect,
    deps: { createImageBitmap: createImageBitmap as never },
    sink: { status: vi.fn(), notice: vi.fn(), draw, closed: vi.fn() },
  })
  const jpeg = (n: number) => encodeDeviceFrame(1, 0, 0, 0, new Uint8Array([0xff, n])).buffer as ArrayBuffer
  c.handlers.frame(jpeg(1))
  c.handlers.frame(jpeg(2))
  c.handlers.frame(jpeg(3))
  expect(createImageBitmap).toHaveBeenCalledTimes(1)
  const b1 = { width: 10, height: 20, close: vi.fn() }
  resolve(b1)
  await new Promise((r) => setTimeout(r, 0))
  // Without a size in the header (0), uses the image size.
  expect(draw).toHaveBeenCalledWith(b1, 10, 20)
  // Skips 2 and decodes only the last one, 3.
  expect(createImageBitmap).toHaveBeenCalledTimes(2)
  const blob = (createImageBitmap.mock.calls[1] as unknown as [Blob])[0]
  // The jsdom Blob has no arrayBuffer, so it is read with FileReader.
  const bytes = await new Promise<ArrayBuffer>((r) => {
    const fr = new FileReader()
    fr.onload = () => r(fr.result as ArrayBuffer)
    fr.readAsArrayBuffer(blob)
  })
  expect([...new Uint8Array(bytes)]).toEqual([0xff, 3])
})

const KEY = new Uint8Array([0, 0, 0, 1, 0x65, 9])
const DELTA = new Uint8Array([0, 0, 0, 1, 0x41, 3])

test('decoder error recovers with a fresh decoder and config before the next key frame', () => {
  const dec = fakeDecoder()
  const c = connectFake()
  const status = vi.fn()
  createDeviceStream({
    connect: c.connect,
    deps: { VideoDecoder: dec.VideoDecoder, EncodedVideoChunk: dec.EncodedVideoChunk },
    sink: { status, notice: vi.fn(), draw: vi.fn(), closed: vi.fn() },
  })
  c.handlers.frame(frame(2, config))
  c.handlers.frame(frame(3, KEY, 10))
  const d0 = dec.made[0]!
  d0.init.error(new Error('decode failed'))
  expect(d0.state).toBe('closed')
  // A delta before the next keyframe is dropped.
  c.handlers.frame(frame(4, DELTA, 20))
  c.handlers.frame(frame(3, KEY, 30))
  const d1 = dec.made[1]!
  expect(d1).toBeDefined()
  expect(d1.configured).toEqual([{ codec: 'avc1.640028', optimizeForLatency: true }])
  expect(d1.chunks.map((x) => x.type)).toEqual(['key'])
  expect([...d1.chunks[0]!.data]).toEqual([...config, ...KEY])
  c.handlers.frame(frame(4, DELTA, 40))
  expect(d1.chunks.map((x) => x.type)).toEqual(['key', 'delta'])
  expect(status).not.toHaveBeenCalled()
})

test('repeated decoder errors surface an error state', () => {
  const dec = fakeDecoder()
  const c = connectFake()
  const status = vi.fn()
  createDeviceStream({
    connect: c.connect,
    deps: { VideoDecoder: dec.VideoDecoder, EncodedVideoChunk: dec.EncodedVideoChunk },
    sink: { status, notice: vi.fn(), draw: vi.fn(), closed: vi.fn() },
  })
  c.handlers.frame(frame(2, config))
  for (let i = 0; i < 4; i++) {
    c.handlers.frame(frame(3, KEY, i * 10))
    dec.made.at(-1)!.init.error(new Error('bad'))
  }
  expect(status).toHaveBeenCalledWith(expect.objectContaining({ state: 'error', code: 'decode_failed' }))
  // No further decoders are created after that.
  const made = dec.made.length
  c.handlers.frame(frame(3, KEY, 99))
  expect(dec.made.length).toBe(made)
})

test('configure that throws surfaces an error state', () => {
  const dec = fakeDecoder()
  const c = connectFake()
  const status = vi.fn()
  class Throwing extends (dec.VideoDecoder as unknown as new (i: unknown) => { configure(c: unknown): void }) {
    override configure() {
      throw new TypeError('unsupported codec')
    }
  }
  createDeviceStream({
    connect: c.connect,
    deps: { VideoDecoder: Throwing as never, EncodedVideoChunk: dec.EncodedVideoChunk },
    sink: { status, notice: vi.fn(), draw: vi.fn(), closed: vi.fn() },
  })
  c.handlers.frame(frame(2, config))
  expect(status).toHaveBeenCalledWith(expect.objectContaining({ state: 'error', code: 'decode_failed' }))
})

test('on iOS, asks for a keyframe when the decoder falls behind, and for JPEG when it cannot decode', () => {
  const dec = fakeDecoder()
  const c = connectFake()
  const status = vi.fn()
  createDeviceStream({
    connect: c.connect,
    deps: { VideoDecoder: dec.VideoDecoder, EncodedVideoChunk: dec.EncodedVideoChunk },
    sink: { status, notice: vi.fn(), draw: vi.fn(), closed: vi.fn() },
    jpeg: true,
  })
  c.handlers.status({ type: 'status', state: 'live' })
  c.handlers.frame(frame(2, config))
  const key = new Uint8Array([0, 0, 0, 1, 0x65, 1])
  c.handlers.frame(frame(3, key))
  dec.made[0]!.decodeQueueSize = 8
  c.handlers.frame(frame(4, new Uint8Array([0, 0, 0, 1, 0x41, 3]), 20))
  // Does not ask again while waiting.
  c.handlers.frame(frame(4, new Uint8Array([0, 0, 0, 1, 0x41, 4]), 30))
  expect(c.sent).toEqual([{ type: 'video', want: 'key' }])
  dec.made[0]!.decodeQueueSize = 0
  for (let i = 0; i < 4; i++) {
    c.handlers.frame(frame(3, key, 40 + i))
    dec.made.at(-1)!.init.error(new DOMException('broken'))
  }
  expect(c.sent.at(-1)).toEqual({ type: 'video', want: 'jpeg' })
  expect(status.mock.calls.map(([s]) => (s as DeviceStatus).state)).toEqual(['live'])
  // H.264 that arrives during the switch is dropped.
  const made = dec.made.length
  c.handlers.frame(frame(2, config))
  c.handlers.frame(frame(3, key, 90))
  expect(dec.made).toHaveLength(made)
})

test('without WebCodecs, asks for JPEG after the connection opens', () => {
  const c = connectFake()
  createDeviceStream({
    connect: c.connect,
    deps: {},
    sink: { status: vi.fn(), notice: vi.fn(), draw: vi.fn(), closed: vi.fn() },
    jpeg: true,
  })
  expect(c.sent).toEqual([])
  c.handlers.status({ type: 'status', state: 'starting' })
  c.handlers.status({ type: 'status', state: 'live' })
  expect(c.sent).toEqual([{ type: 'video', want: 'jpeg' }])
})
