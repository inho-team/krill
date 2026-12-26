/// <reference lib="dom" />
// The computer screen that runs in the in-app WebView. scripts/build-screen.mts bundles it into one file in page.generated.ts.
// The app holds the connection and only passes frames. Here H.264 is decoded and drawn, and gestures become input.
import type { ScreenInput } from '@pitter/protocol'
import type { ScreenHandlers } from '../../../web/src/api/client'
import { browserDeps, canDecodeH264 } from '../../../web/src/device/device-stream'
import { createScreenStream, type ScreenStream } from '../../../web/src/screen/screen-stream'
import type { FromPage, ToPage } from './bridge'
import { Gestures, type Act, type Touch as Finger } from './gestures'

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(data: string): void }
    pitterScreen(m: ToPage): void
  }
}

/** Time for that computer to process the last move when a drag ends. */
const LIFT_MS = 40

const post = (m: FromPage) => window.ReactNativeWebView?.postMessage(JSON.stringify(m))
const stage = document.getElementById('stage')!
const canvas = document.getElementById('screen') as HTMLCanvasElement
const deps = { ...browserDeps(), softDecode: false }

let stream: ScreenStream | undefined
let handlers: ScreenHandlers | undefined
let size = { width: 16, height: 9 }
let allowed = false

/** Fits the screen into its area, keeping the ratio. Zoom goes on top of that. */
function layout() {
  const box = { width: stage.clientWidth, height: stage.clientHeight }
  const scale = Math.min(box.width / size.width, box.height / size.height) || 1
  canvas.style.width = `${size.width * scale}px`
  canvas.style.height = `${size.height * scale}px`
  for (const act of gestures.resize(box)) apply(act)
}

const bytes = (b64: string): ArrayBuffer => {
  const text = atob(b64)
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i)
  return out.buffer
}

let drawn = false

function open() {
  stream?.close()
  drawn = false
  stream = createScreenStream({
    connect: (h) => {
      handlers = h
      return { send: (input) => post({ type: 'send', input }), close: () => (handlers = undefined) }
    },
    deps,
    sink: {
      status: () => undefined,
      draw: (image, width, height) => {
        if (canvas.width !== width) canvas.width = width
        if (canvas.height !== height) canvas.height = height
        canvas.getContext('2d')?.drawImage(image, 0, 0)
        if (drawn && size.width === width && size.height === height) return
        drawn = true
        size = { width, height }
        layout()
        post({ type: 'drawn', width, height })
      },
      lost: (why) => typeof why === 'string' && post({ type: 'lost', why }),
    },
  })
}

// ── Gestures ──
const gestures = new Gestures({ width: stage.clientWidth, height: stage.clientHeight })
/** A press that started outside the screen (the margin). Nothing is sent until it is lifted, so the edge is not pressed by mistake. */
let outside = false
let held = 0
let dragged = false
let lift: { timer: ReturnType<typeof setTimeout>; input: ScreenInput } | undefined
let longTimer: ReturnType<typeof setTimeout> | undefined

const send = (input: ScreenInput) => allowed && post({ type: 'send', input })
const finishLift = () => {
  if (!lift) return
  clearTimeout(lift.timer)
  send(lift.input)
  lift = undefined
}

function apply(act: Act) {
  if (act.kind === 'view') {
    const { scale, x, y } = act.view
    canvas.style.transform = `translate(${x}px,${y}px) scale(${scale})`
    return post({ type: 'zoom', on: scale > 1 })
  }
  if (act.kind === 'wheel') {
    finishLift()
    const cut = (n: number) => Math.max(-2000, Math.min(2000, Math.round(n)))
    return void send({ type: 'wheel', dx: cut(act.dx), dy: cut(act.dy) })
  }
  const box = canvas.getBoundingClientRect()
  const rx = (act.x - box.left) / box.width
  const ry = (act.y - box.top) / box.height
  const was = held
  held = act.buttons
  // With nothing pressed, do not send what starts outside the screen. A drag that leaves the screen sticks to the edge.
  if (!was) outside = rx < 0 || rx > 1 || ry < 0 || ry > 1
  if (outside) return
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  const input: ScreenInput = { type: 'pointer', x: clamp(rx), y: clamp(ry), buttons: act.buttons, clicks: act.count }
  finishLift()
  const lifted = dragged && !act.buttons
  dragged = !!was && !!act.buttons
  // Delay briefly only when releasing a drag. A tap is released right away.
  if (lifted) lift = { input, timer: setTimeout(finishLift, LIFT_MS) }
  else send(input)
}

const fingers = (e: TouchEvent): Finger[] =>
  Array.from(e.touches, (t) => ({ id: t.identifier, x: t.clientX, y: t.clientY }))
function onTouch(e: TouchEvent) {
  e.preventDefault()
  for (const act of gestures.touch(fingers(e), e.timeStamp)) apply(act)
  clearTimeout(longTimer)
  const at = gestures.longAt
  if (at !== undefined)
    longTimer = setTimeout(() => gestures.tick(performance.now()).forEach(apply), Math.max(0, at - e.timeStamp))
}
for (const name of ['touchstart', 'touchmove', 'touchend'] as const)
  stage.addEventListener(name, onTouch, { passive: false })
stage.addEventListener('touchcancel', () => {
  clearTimeout(longTimer)
  gestures.cancel().forEach(apply)
})
window.addEventListener('resize', layout)

window.pitterScreen = (m) => {
  switch (m.type) {
    case 'open':
      return open()
    case 'status':
      return handlers?.status(m.status)
    case 'frame':
      return handlers?.frame(bytes(m.data))
    case 'stale':
      drawn = false
      return stream?.markStale()
    case 'close':
      stream?.close()
      stream = undefined
      return
    case 'allow':
      if (allowed && !m.on) {
        clearTimeout(longTimer)
        if (lift) clearTimeout(lift.timer)
        lift = undefined
        gestures.cancel()
        held = 0
        dragged = outside = false
      }
      allowed = m.on
      return
    case 'fit':
      return gestures.fit().forEach(apply)
  }
}

layout()
post({ type: 'ready', h264: canDecodeH264(deps) })
