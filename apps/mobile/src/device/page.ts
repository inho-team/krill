/// <reference lib="dom" />
// The simulator/emulator screen and agent browser screen that run in the in-app WebView. scripts/build-screen.mts bundles them into one file.
// The app holds the connection and only passes frames. Here images are decoded and drawn, and fingers become touch input.
import type { DeviceHandlers } from '../../../web/src/api/client'
import { pointInput, turnedSize, type TouchPhase, type Turn } from '../../../web/src/device/device-input'
import {
  browserDeps,
  canDecodeH264,
  createDeviceStream,
  type DeviceStream,
} from '../../../web/src/device/device-stream'
import type { FromPage, ToPage } from './bridge'

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(data: string): void }
    pitterDevice(m: ToPage): void
  }
}

const post = (m: FromPage) => window.ReactNativeWebView?.postMessage(JSON.stringify(m))
const stage = document.getElementById('stage')!
const canvas = document.getElementById('screen') as HTMLCanvasElement
const deps = { ...browserDeps(), softDecode: false }

let stream: DeviceStream | undefined
let handlers: DeviceHandlers | undefined
let size = { width: 9, height: 16 }
/** On an iOS device in landscape the image arrives in portrait. It is rotated upright by this angle. */
let turn: Turn
let allowed = false
let drawn = false
/** Where the agent last pressed. */
let point: { x: number; y: number } | null = null
const mark = document.createElement('div')
mark.id = 'point'
stage.append(mark)

/** Fits the screen into its area, keeping the ratio. */
function layout() {
  const shown = turnedSize(size, turn)
  const scale = Math.min(stage.clientWidth / shown.width, stage.clientHeight / shown.height) || 1
  canvas.style.width = `${size.width * scale}px`
  canvas.style.height = `${size.height * scale}px`
  canvas.style.transform = turn ? `rotate(${turn}deg)` : ''
  if (!point) return void (mark.style.display = 'none')
  mark.style.display = 'block'
  mark.style.left = `${(stage.clientWidth - size.width * scale) / 2 + point.x * size.width * scale}px`
  mark.style.top = `${(stage.clientHeight - size.height * scale) / 2 + point.y * size.height * scale}px`
}

const bytes = (b64: string): ArrayBuffer => {
  const text = atob(b64)
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i)
  return out.buffer
}

function open(jpeg: boolean) {
  stream?.close()
  drawn = false
  turn = undefined
  stream = createDeviceStream({
    connect: (h) => {
      handlers = h
      return { send: (input) => post({ type: 'send', input }), close: () => (handlers = undefined) }
    },
    deps,
    jpeg,
    sink: {
      status: (status) => post({ type: 'status', status }),
      notice: (code) => post({ type: 'notice', code }),
      draw: (image, width, height) => {
        if (canvas.width !== width) canvas.width = width
        if (canvas.height !== height) canvas.height = height
        canvas.getContext('2d')?.drawImage(image, 0, 0)
        if (size.width !== width || size.height !== height) {
          size = { width, height }
          layout()
        }
        if (drawn) return
        drawn = true
        post({ type: 'drawn' })
      },
      closed: () => undefined,
    },
  })
}

// ── Fingers: only the first finger that touches is sent as a touch. ──
let finger: number | undefined

function touch(phase: TouchPhase, t: Touch, cancelled = false) {
  const box = stage.getBoundingClientRect()
  const input = pointInput(
    phase,
    { width: box.width, height: box.height },
    turnedSize(size, turn),
    t.clientX - box.left,
    t.clientY - box.top,
    turn,
  )
  if (input && cancelled) post({ type: 'send', input, cancelled })
  else if (input) stream?.send(input)
  return !!input
}
const find = (list: TouchList) => Array.from(list).find((t) => t.identifier === finger)

stage.addEventListener(
  'touchstart',
  (e) => {
    e.preventDefault()
    if (!allowed || finger !== undefined) return
    const t = e.changedTouches[0]!
    // Do not send what starts outside the screen (the margin).
    if (touch('begin', t)) finger = t.identifier
  },
  { passive: false },
)
stage.addEventListener(
  'touchmove',
  (e) => {
    e.preventDefault()
    const t = find(e.changedTouches)
    if (t) touch('move', t)
  },
  { passive: false },
)
const lift = (e: TouchEvent) => {
  e.preventDefault()
  const t = find(e.changedTouches)
  if (!t) return
  touch('end', t, e.type === 'touchcancel')
  finger = undefined
}
stage.addEventListener('touchend', lift, { passive: false })
stage.addEventListener('touchcancel', lift, { passive: false })
window.addEventListener('resize', layout)

window.pitterDevice = (m) => {
  switch (m.type) {
    case 'open':
      return open(m.jpeg === true)
    case 'status':
      if (turn !== m.status.turn) {
        turn = m.status.turn
        layout()
      }
      return handlers?.status(m.status)
    case 'frame':
      return handlers?.frame(bytes(m.data))
    case 'close':
      stream?.close()
      stream = undefined
      finger = undefined
      return
    case 'point':
      point = m.at
      return layout()
    case 'allow':
      allowed = m.on
      if (!m.on) finger = undefined
      return
  }
}

layout()
post({ type: 'ready', h264: canDecodeH264(deps) })
