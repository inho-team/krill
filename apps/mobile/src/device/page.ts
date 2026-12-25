/// <reference lib="dom" />
// 앱 안의 WebView에서 도는 시뮬레이터·에뮬레이터 화면과 에이전트 브라우저 화면. scripts/build-screen.mts가 한 파일로 묶는다.
// 연결은 앱이 쥐고 프레임만 넘겨준다. 여기서는 그림을 풀어 그리고 손가락을 터치 입력으로 바꾼다.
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
/** 가로로 눕힌 iOS는 그림이 세로로 온다. 이 각도로 돌려 세운다. */
let turn: Turn
let allowed = false
let drawn = false
/** 에이전트가 마지막으로 누른 자리. */
let point: { x: number; y: number } | null = null
const mark = document.createElement('div')
mark.id = 'point'
stage.append(mark)

/** 화면을 자리에 비율대로 맞춘다. */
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

// ── 손가락: 처음 닿은 손가락 하나만 터치로 보낸다. ──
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
    // 화면 밖(여백)에서 시작한 것은 보내지 않는다.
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
