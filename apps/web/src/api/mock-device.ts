import { encodeDeviceFrame, type DeviceInput, type DeviceListResponse } from '@pitter/protocol'
import type { DeviceConnection, DeviceHandlers, PitterClient } from './client.js'

// 가짜 API(?mock=1)의 시뮬레이터·에뮬레이터. 화면은 캔버스로 그린 가짜 JPEG를 5fps로 보낸다.
const lists: Record<string, DeviceListResponse> = {
  mac: {
    devices: [
      { hostId: 'mac', id: 'ios:MOCK-IPHONE', platform: 'ios', name: 'iPhone 17 Pro', state: 'booted' },
      {
        hostId: 'mac',
        id: 'ios:MOCK-IPAD',
        runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-26-0',
        platform: 'ios',
        name: 'iPad Air',
        state: 'shutdown',
      },
      { hostId: 'mac', id: 'android:Pixel_8', avd: true, platform: 'android', name: 'Pixel_8', state: 'shutdown' },
    ],
    ios: { available: true },
    android: { available: true },
  },
  mini: {
    devices: [{ hostId: 'mini', id: 'ios:MOCK-MINI', platform: 'ios', name: 'iPhone 16', state: 'booted' }],
    ios: { available: true },
    android: { available: false, message: 'Android SDK is not installed on this computer' },
  },
}

const W = 390
const H = 844

/** 가짜 기기가 받은 입력(e2e가 `window.__pitterDeviceInputs`로 읽는다). */
function recordInput(input: DeviceInput): void {
  const w = window as unknown as { __pitterDeviceInputs?: DeviceInput[] }
  ;(w.__pitterDeviceInputs ??= []).push(input)
}

function fakeStream(handlers: DeviceHandlers): DeviceConnection {
  let touch: { x: number; y: number } | undefined
  let frame = 0
  let closed = false
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const paint = () => {
    const ctx = canvas.getContext('2d')
    if (!ctx || closed) return
    ctx.fillStyle = '#1B2A3A'
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = '#E8B86B'
    ctx.font = '600 28px system-ui'
    ctx.fillText('krill mock', 32, 120)
    ctx.font = '20px system-ui'
    ctx.fillText(`frame ${++frame}`, 32, 160)
    if (touch) {
      ctx.beginPath()
      ctx.arc(touch.x * W, touch.y * H, 22, 0, Math.PI * 2)
      ctx.fill()
    }
    canvas.toBlob(
      (blob) =>
        void blob?.arrayBuffer().then((b) => {
          if (closed) return
          const out = encodeDeviceFrame(1, W, H, Date.now(), new Uint8Array(b))
          handlers.frame(out.buffer as ArrayBuffer)
        }),
      'image/jpeg',
      0.8,
    )
  }
  setTimeout(() => !closed && handlers.status({ type: 'status', state: 'starting' }), 0)
  const startTimer = setTimeout(() => {
    if (closed) return
    handlers.status({ type: 'status', state: 'live', width: W, height: H })
    paint()
  }, 400)
  const timer = setInterval(paint, 200)
  return {
    send: (input: DeviceInput) => {
      recordInput(input)
      if (input.type === 'touch') touch = input.phase === 'end' ? undefined : { x: input.x, y: input.y }
    },
    close: () => {
      closed = true
      clearTimeout(startTimer)
      clearInterval(timer)
    },
  }
}

export function createMockDevices(): PitterClient['devices'] {
  return {
    list: async (hostId) => lists[hostId] ?? { devices: [], ios: { available: true }, android: { available: true } },
    open: async (hostId, deviceId) => ({ session: `mock:${hostId}:${deviceId}` }),
    shutdown: async () => undefined,
    connect: (_session, handlers) => fakeStream(handlers),
  }
}
