import { encodeDeviceFrame, type ScreenInput } from '@pitter/protocol'
import type { DeviceStreamDeps } from '../device/device-stream.js'
import type { PitterClient, ScreenConnection, ScreenHandlers } from './client.js'

// 가짜 API(?mock=1)의 컴퓨터 화면. 브라우저가 H.264를 만들지 못할 수 있어, 프레임에는 그릴 내용만 싣고
// 가짜 디코더(mockScreenDeps)가 캔버스로 그린다. 연결, ack, 상태는 진짜 화면 스트림이 다룬다.
const W = 1920
const H = 1080
const FRAME_MS = 100
/** 재생기가 코덱을 읽을 SPS(High 4.0). */
const CONFIG = new Uint8Array([0, 0, 0, 1, 0x67, 0x64, 0x00, 0x28, 0xac])

/** 프레임 하나에 실은 그림. */
type Scene = { n: number; x: number; y: number; down: boolean; typed: string[] }

/** e2e가 `window.__pitterScreen`으로 보고 움직인다. */
type MockScreenControl = {
  /** 받은 입력(ack는 뺀다). */
  inputs: ScreenInput[]
  /** 지금 연결을 이 닫기 코드로 끊는다. */
  drop(code: number): void
}

function control(): MockScreenControl {
  const w = window as unknown as { __pitterScreen?: MockScreenControl }
  return (w.__pitterScreen ??= { inputs: [], drop: () => undefined })
}

function fakeStream(handlers: ScreenHandlers): ScreenConnection {
  const scene: Scene = { n: 0, x: 0.5, y: 0.5, down: false, typed: [] }
  const frame = (kind: 2 | 3 | 4, data: Uint8Array) =>
    handlers.frame(encodeDeviceFrame(kind, W, H, performance.now(), data).buffer as ArrayBuffer)
  const paint = () => {
    scene.n++
    frame(scene.n === 1 ? 3 : 4, new TextEncoder().encode(JSON.stringify(scene)))
  }
  const status = () => handlers.status({ type: 'status', state: 'live', width: W, height: H, canControl: true })
  let frames: ReturnType<typeof setInterval> | undefined
  const start = setTimeout(() => {
    status()
    frame(2, CONFIG)
    paint()
    frames = setInterval(paint, FRAME_MS)
  }, 400)
  const pings = setInterval(status, 5000)
  const stop = () => {
    clearTimeout(start)
    clearInterval(frames)
    clearInterval(pings)
  }
  control().drop = (code) => {
    stop()
    handlers.closed(code)
  }
  return {
    send: (input) => {
      if (input.type === 'ack') return
      control().inputs.push(input)
      if (input.type === 'pointer') Object.assign(scene, { x: input.x, y: input.y, down: input.buttons > 0 })
      if (input.type === 'key' && input.down) scene.typed = [...scene.typed, input.code].slice(-6)
    },
    close: stop,
  }
}

export function createMockScreen(): PitterClient['screen'] {
  return { connect: (_hostId, handlers) => fakeStream(handlers) }
}

function draw(canvas: HTMLCanvasElement, s: Scene): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.fillStyle = '#1B2A3A'
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = '#0F1822'
  ctx.fillRect(0, 0, W, 48)
  ctx.fillStyle = '#E8B86B'
  ctx.fillRect((s.n * 16) % W, H - 24, 160, 24)
  ctx.font = '600 56px system-ui'
  ctx.fillText('pitter mock', 80, 180)
  ctx.font = '40px system-ui'
  ctx.fillText(`frame ${s.n}`, 80, 250)
  ctx.fillText(s.typed.join(' '), 80, 320)
  // 진짜 영상처럼 그 컴퓨터의 커서도 그린다.
  ctx.fillStyle = s.down ? '#F2685E' : '#FFFFFF'
  ctx.beginPath()
  ctx.arc(s.x * W, s.y * H, 18, 0, Math.PI * 2)
  ctx.fill()
}

type Chunk = { data: Uint8Array }

/** 가짜 화면의 프레임을 그리는 디코더. */
class MockDecoder {
  state: CodecState = 'unconfigured'
  decodeQueueSize = 0
  private canvas = document.createElement('canvas')

  constructor(private init: { output(image: unknown): void }) {
    this.canvas.width = W
    this.canvas.height = H
  }
  configure() {
    this.state = 'configured'
  }
  reset() {
    this.state = 'unconfigured'
  }
  close() {
    this.state = 'closed'
  }
  decode({ data }: Chunk) {
    // 재생기가 키프레임 앞에 설정을 붙인다.
    const scene = JSON.parse(new TextDecoder().decode(data.subarray(data.indexOf(0x7b)))) as Scene
    queueMicrotask(() => {
      if (this.state !== 'configured') return
      draw(this.canvas, scene)
      const image = { displayWidth: W, displayHeight: H, close: () => undefined }
      this.init.output(Object.assign(this.canvas, image))
    })
  }
}

class MockChunk {
  data: Uint8Array
  constructor(init: { data: Uint8Array }) {
    this.data = init.data
  }
}

export const mockScreenDeps: DeviceStreamDeps = {
  VideoDecoder: MockDecoder as unknown as typeof VideoDecoder,
  EncodedVideoChunk: MockChunk as unknown as typeof EncodedVideoChunk,
}
