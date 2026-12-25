import { encodeDeviceFrame, SCREEN_CLOSE, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ScreenHandlers } from '../src/api/client.js'
import { createScreenStream } from '../src/screen/screen-stream.js'

const PPS = [0, 0, 0, 1, 0x68, 0xeb, 0xe3, 0xcb]
// SPS(High, 레벨만 다름) + PPS, Annex-B.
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
  /** 그림 하나를 내보낸다. */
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

test('디코더에서 나온 뒤에 ack를 보낸다', () => {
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

test('키프레임 앞의 delta는 그리지 않지만 ack에는 센다', () => {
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

test('디코더가 밀려도 프레임을 버리지 않는다', () => {
  const { h, sent } = open()
  h.frame(config)
  h.frame(key)
  decoder().decodeQueueSize = 20
  h.frame(delta)
  h.frame(delta)
  expect(decoder().chunks).toEqual(['key', 'delta', 'delta'])
  expect(sent).toEqual([])
})

test('설정이 바뀌어 디코더가 비워지면 그 안에 있던 프레임도 ack에 센다', () => {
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

test('같은 설정이 다시 와도 디코더 안의 프레임은 아직 ack에 세지 않는다', () => {
  const { h, sent } = open()
  h.frame(config)
  h.frame(key)
  h.frame(config)
  expect(sent).toEqual([])
  decoder().output()
  expect(sent).toEqual([ack(1)])
})

test('디코더 오류는 lost(decode_failed) 한 번이고 연결을 닫는다', () => {
  const { h, sent, sink, disconnect } = open()
  h.frame(config)
  h.frame(key)
  decoder().init.error(new Error('bad'))
  expect(sink.lost).toHaveBeenCalledExactlyOnceWith('decode_failed')
  expect(disconnect).toHaveBeenCalledOnce()
  expect(decoder().state).toBe('closed')
  // 그 뒤에 무엇이 와도 다시 알리거나 보내지 않는다.
  h.frame(key)
  h.status(live)
  h.closed(SCREEN_CLOSE.retry)
  vi.advanceTimersByTime(60_000)
  expect(sink.lost).toHaveBeenCalledOnce()
  expect(sink.status).not.toHaveBeenCalled()
  expect(FakeDecoder.all).toHaveLength(1)
  expect(sent).toEqual([])
})

// 주기 키프레임이 없어, 프레임 하나를 받아 주지 않은 디코더로는 이어서 그릴 수 없다.
test.each(['configure', 'decode'] as const)('디코더가 %s를 거절해도 lost(decode_failed)다', (step) => {
  FakeDecoder.refuse = step
  const { h, sink, disconnect } = open()
  h.frame(config)
  h.frame(key)
  expect(sink.lost).toHaveBeenCalledExactlyOnceWith('decode_failed')
  expect(disconnect).toHaveBeenCalledOnce()
})

test('12초 동안 아무것도 오지 않으면 lost(silent), 상태만 와도 살아 있다', () => {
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

test('연결이 닫히면 닫기 코드를 한 번 알리고 시계를 멈춘다', () => {
  const { h, sink } = open()
  h.closed(SCREEN_CLOSE.disabled)
  expect(sink.lost).toHaveBeenCalledExactlyOnceWith({ code: SCREEN_CLOSE.disabled })
  expect(vi.getTimerCount()).toBe(0)
})

test('닫은 뒤에 나온 그림은 그리지 않고 닫는다', () => {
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

test('낡았다고 친 그림은 넘기지 않고 ack만 하며, 그 뒤에 받은 그림은 넘긴다', () => {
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

test('디코더가 비워지면 낡은 그림도 사라져 새 그림을 삼키지 않는다', () => {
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

test('그림을 내지 않고 멈춘 하드웨어 디코더는 소프트웨어로 바꾼다', () => {
  const deps = { softDecode: false }
  const a = open(deps)
  a.h.frame(config)
  vi.advanceTimersByTime(5000)
  expect(a.sink.lost).not.toHaveBeenCalled()
  a.h.frame(key)
  vi.advanceTimersByTime(3000)
  expect(a.sink.lost).toHaveBeenCalledWith('decode_failed')
  expect(deps.softDecode).toBe(true)
  // 다시 붙은 뒤에는 소프트웨어로 풀고, 또 바꾸지 않는다.
  const b = open(deps)
  b.h.frame(config)
  b.h.frame(key)
  expect(decoder().config).toMatchObject({ hardwareAcceleration: 'prefer-software' })
  vi.advanceTimersByTime(5000)
  expect(b.sink.lost).not.toHaveBeenCalled()
})

test('그림이 나오는 디코더와 웹의 디코더는 바꾸지 않는다', () => {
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
