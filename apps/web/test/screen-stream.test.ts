import { encodeDeviceFrame, SCREEN_CLOSE, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ScreenHandlers } from '../src/api/client.js'
import { createScreenStream } from '../src/screen/screen-stream.js'

const PPS = [0, 0, 0, 1, 0x68, 0xeb, 0xe3, 0xcb]
// SPS (High, only the level differs) + PPS, Annex-B.
const sps = (level: number) => new Uint8Array([0, 0, 0, 1, 0x67, 0x64, 0x00, level, 0xac, 0xd9, ...PPS])
const frame = (kind: 1 | 2 | 3 | 4, data: Uint8Array) =>
  encodeDeviceFrame(kind, 1920, 1080, 0, data).buffer as ArrayBuffer
const config = frame(2, sps(0x28))
const otherConfig = frame(2, sps(0x33))
const key = frame(3, new Uint8Array([0, 0, 0, 1, 0x65, 9]))
const delta = frame(4, new Uint8Array([0, 0, 0, 1, 0x41, 3]))
const live: ScreenStatus = { type: 'status', state: 'live', width: 1920, height: 1080, canControl: true }

class FakeDecoder {
  static all: FakeDecoder[] = []
  static refuse: 'configure' | 'decode' | undefined
  state = 'unconfigured'
  decodeQueueSize = 0
  chunks: string[] = []
  constructor(readonly init: { output(f: unknown): void; error(e: Error): void }) {
    FakeDecoder.all.push(this)
  }
  config: unknown
  configure(config: unknown) {
    this.config = config
    if (FakeDecoder.refuse === 'configure') throw new TypeError('unsupported')
    this.state = 'configured'
  }
  decode(c: { type: string }) {
    if (FakeDecoder.refuse === 'decode') throw new TypeError('bad chunk')
    this.chunks.push(c.type)
  }
  reset() {
    this.state = 'unconfigured'
  }
  close() {
    this.state = 'closed'
  }
  /** Emits one picture. */
  output() {
    const image = { displayWidth: 1920, displayHeight: 1080, close: vi.fn() }
    this.init.output(image)
    return image
  }
}
class FakeChunk {
  type: string
  constructor(i: { type: string }) {
    this.type = i.type
  }
}

function open(extra: { softDecode?: boolean } = {}) {
  let h!: ScreenHandlers
  const sent: ScreenInput[] = []
  const disconnect = vi.fn()
  const sink = { status: vi.fn(), draw: vi.fn(), lost: vi.fn() }
  const stream = createScreenStream({
    connect: (handlers) => {
      h = handlers
      return { send: (i) => void sent.push(i), close: disconnect }
    },
    deps: Object.assign(extra, { VideoDecoder: FakeDecoder as never, EncodedVideoChunk: FakeChunk as never }),
    sink,
  })
  return { h, sent, disconnect, sink, stream }
}
const decoder = () => FakeDecoder.all.at(-1)!
const ack = (frames: number) => ({ type: 'ack', frames })

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  FakeDecoder.all = []
  FakeDecoder.refuse = undefined
})

test('sends the ack after the frame leaves the decoder', () => {
  const { h, sent, sink } = open()
  h.frame(config)
  h.frame(key)
  h.frame(delta)
  expect(sent).toEqual([])
  const image = decoder().output()
  expect(sink.draw).toHaveBeenCalledExactlyOnceWith(image, 1920, 1080)
  expect(image.close).toHaveBeenCalledOnce()
  expect(sent).toEqual([ack(1)])
  decoder().output()
  expect(sent).toEqual([ack(1), ack(2)])
})

test('deltas before a keyframe are not drawn but count in the ack', () => {
  const { h, sent } = open()
  h.frame(delta)
  h.frame(config)
  h.frame(delta)
  expect(decoder().chunks).toEqual([])
  expect(sent).toEqual([ack(1), ack(2)])
  h.frame(key)
  expect(sent).toHaveLength(2)
  decoder().output()
  expect(sent.at(-1)).toEqual(ack(3))
})

test('keeps every frame even when the decoder falls behind', () => {
  const { h, sent } = open()
  h.frame(config)
  h.frame(key)
  decoder().decodeQueueSize = 20
  h.frame(delta)
  h.frame(delta)
  expect(decoder().chunks).toEqual(['key', 'delta', 'delta'])
  expect(sent).toEqual([])
})

test('frames inside a decoder that a config change flushes also count in the ack', () => {
  const { h, sent } = open()
  h.frame(config)
  h.frame(key)
  h.frame(delta)
  h.frame(otherConfig)
  expect(sent).toEqual([ack(2)])
  h.frame(key)
  decoder().output()
  expect(sent).toEqual([ack(2), ack(3)])
})

test('receiving the same config again does not ack frames still inside the decoder', () => {
  const { h, sent } = open()
  h.frame(config)
  h.frame(key)
  h.frame(config)
  expect(sent).toEqual([])
  decoder().output()
  expect(sent).toEqual([ack(1)])
})

test('a decoder error reports lost(decode_failed) once and closes the connection', () => {
  const { h, sent, sink, disconnect } = open()
  h.frame(config)
  h.frame(key)
  decoder().init.error(new Error('bad'))
  expect(sink.lost).toHaveBeenCalledExactlyOnceWith('decode_failed')
  expect(disconnect).toHaveBeenCalledOnce()
  expect(decoder().state).toBe('closed')
  // Nothing that arrives afterwards is reported or sent again.
  h.frame(key)
  h.status(live)
  h.closed(SCREEN_CLOSE.retry)
  vi.advanceTimersByTime(60_000)
  expect(sink.lost).toHaveBeenCalledOnce()
  expect(sink.status).not.toHaveBeenCalled()
  expect(FakeDecoder.all).toHaveLength(1)
  expect(sent).toEqual([])
})

// There are no periodic keyframes, so a decoder that refused one frame cannot continue drawing.
test.each(['configure', 'decode'] as const)('a decoder that rejects %s is also lost(decode_failed)', (step) => {
  FakeDecoder.refuse = step
  const { h, sink, disconnect } = open()
  h.frame(config)
  h.frame(key)
  expect(sink.lost).toHaveBeenCalledExactlyOnceWith('decode_failed')
  expect(disconnect).toHaveBeenCalledOnce()
})

test('12 seconds of nothing is lost(silent), but a status message alone keeps it alive', () => {
  const { h, sink, disconnect } = open()
  vi.advanceTimersByTime(11_999)
  h.status(live)
  expect(sink.status).toHaveBeenCalledWith(live)
  vi.advanceTimersByTime(11_999)
  h.frame(config)
  vi.advanceTimersByTime(11_999)
  expect(sink.lost).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(sink.lost).toHaveBeenCalledExactlyOnceWith('silent')
  expect(disconnect).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

test('reports the close code once and stops the clock when the connection closes', () => {
  const { h, sink } = open()
  h.closed(SCREEN_CLOSE.disabled)
  expect(sink.lost).toHaveBeenCalledExactlyOnceWith({ code: SCREEN_CLOSE.disabled })
  expect(vi.getTimerCount()).toBe(0)
})

test('closes pictures that come out after close without drawing them', () => {
  const { h, sent, sink, stream, disconnect } = open()
  h.frame(config)
  h.frame(key)
  stream.send({ type: 'release' })
  stream.close()
  const image = decoder().output()
  expect(image.close).toHaveBeenCalledOnce()
  expect(sink.draw).not.toHaveBeenCalled()
  stream.send({ type: 'release' })
  stream.close()
  h.closed(1005)
  expect(sent).toEqual([{ type: 'release' }])
  expect(disconnect).toHaveBeenCalledOnce()
  expect(sink.lost).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

test('pictures marked stale are only acked, not passed on, and pictures received later are passed on', () => {
  const { h, sent, sink, stream } = open()
  h.frame(config)
  h.frame(key)
  h.frame(delta)
  stream.markStale()
  h.frame(key)
  decoder().output()
  decoder().output()
  expect(sink.draw).not.toHaveBeenCalled()
  expect(sent).toEqual([ack(1), ack(2)])
  const image = decoder().output()
  expect(sink.draw).toHaveBeenCalledExactlyOnceWith(image, 1920, 1080)
})

test('flushing the decoder also drops stale pictures, so new pictures are not swallowed', () => {
  const { h, sink, stream } = open()
  h.frame(config)
  h.frame(key)
  h.frame(delta)
  stream.markStale()
  h.frame(otherConfig)
  h.frame(key)
  decoder().output()
  expect(sink.draw).toHaveBeenCalledOnce()
})

test('replaces a hardware decoder that stalls without output with software', () => {
  const deps = { softDecode: false }
  const a = open(deps)
  a.h.frame(config)
  vi.advanceTimersByTime(5000)
  expect(a.sink.lost).not.toHaveBeenCalled()
  a.h.frame(key)
  vi.advanceTimersByTime(3000)
  expect(a.sink.lost).toHaveBeenCalledWith('decode_failed')
  expect(deps.softDecode).toBe(true)
  // After reconnecting it decodes in software and does not switch again.
  const b = open(deps)
  b.h.frame(config)
  b.h.frame(key)
  expect(decoder().config).toMatchObject({ hardwareAcceleration: 'prefer-software' })
  vi.advanceTimersByTime(5000)
  expect(b.sink.lost).not.toHaveBeenCalled()
})

test('does not replace a decoder that produces pictures, or the decoder on the web', () => {
  const deps = { softDecode: false }
  const a = open(deps)
  a.h.frame(config)
  a.h.frame(key)
  decoder().output()
  a.h.frame(delta)
  vi.advanceTimersByTime(5000)
  expect(deps.softDecode).toBe(false)
  expect(a.sink.lost).not.toHaveBeenCalled()
  const web = open()
  web.h.frame(config)
  web.h.frame(key)
  vi.advanceTimersByTime(5000)
  expect(web.sink.lost).not.toHaveBeenCalled()
})
